"""Local Chromium benchmark. Requires Playwright and psutil."""
import json
import statistics
import tempfile
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

import psutil
from playwright.sync_api import sync_playwright


def monitor(stop, samples, cpu=None):
    root = psutil.Process()
    while not stop.wait(.025):
        rss = 0
        for proc in root.children(recursive=True):
            try:
                if proc.name() == "chromium":
                    rss += proc.memory_info().rss
                    if cpu is not None:
                        usage = proc.cpu_times()
                        value = usage.user + usage.system
                        key = (proc.pid, proc.create_time())
                        start = cpu.get(key, (value, value))[0]
                        cpu[key] = (start, value)
            except psutil.NoSuchProcess:
                pass
        samples.append(rss / 2**20)


def run(pw, origin, path):
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    stop = threading.Event()
    samples = []
    cpu = {}
    thread = threading.Thread(target=monitor, args=(stop, samples, cpu), daemon=True)
    thread.start()
    page = browser.new_page()
    page.route('**/*', lambda route: route.continue_() if
               route.request.url.startswith(origin + '/') and route.request.method == 'GET'
               else route.abort())
    page.goto(origin)
    page.evaluate("""() => {
      window.tick = performance.now()
      window.gap = 0
      setInterval(()=>{const t=performance.now(); gap=Math.max(gap,t-tick);tick=t},10)
    }""")
    stats = {}

    def phase(name, action, selector):
        page.evaluate('() => {gap=0;tick=performance.now()}')
        start = time.perf_counter()
        action()
        if selector:
            page.wait_for_function("s => !!document.querySelector(s)", arg=selector, timeout=60000)
        stats[name] = round(1000*(time.perf_counter()-start))
        page.wait_for_timeout(50)
        stats[name + '_gap'] = round(page.evaluate('gap'))

    phase('load', lambda: page.set_input_files('#file-input', path), '.stats-grid')
    phase('scan', lambda: page.click('[data-tab="forensics"]'), '#add-rule')
    page.click('[data-tab="history"]')
    recipe = dict(version=1, operations=[dict(type='trimWhitespace', column='*'),
                                        dict(type='removeDuplicates')])
    phase('preview', lambda: page.set_input_files('#recipe-input', dict(
        name='plan.json', mimeType='application/json', buffer=json.dumps(recipe).encode())),
        '#approve-repair')
    page.click('#approve-repair')
    page.wait_for_selector('.history-step')

    def save(selector):
        with page.expect_download(timeout=60000) as item:
            page.click(selector)
        assert item.value.path().stat().st_size > 0

    phase('report', lambda: save('#save-report'), None)
    phase('export', lambda: save('#export-btn'), None)
    page.click('#open-comparison')
    for selector in ['#previous-file', '#current-file']:
        page.set_input_files(selector, path)
    page.click('#sources button')
    page.check('#keys input[value="0"]')
    phase('compare', lambda: page.click('#run-comparison'), '#records article')
    stop.set()
    thread.join()
    stats['sampled_cpu_ms'] = round(1000 * sum(last - first for first, last in cpu.values()))
    stats['peak_RSS_MiB'] = round(max(samples))
    browser.close()
    return stats


if __name__ == '__main__':
    with tempfile.TemporaryDirectory() as tmp, ThreadingHTTPServer(
            ('127.0.0.1', 0), partial(SimpleHTTPRequestHandler, directory='dist')
    ) as server, sync_playwright() as pw:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        for size in [10000, 100000]:
            path = Path(tmp) / 'fixture.csv'
            path.write_text('id,name,amount,city,notes\n'+''.join(
                f'{n}, Customer {n} ,{n%500 if n%10 else ""},Kochi,"one, two"\n'
                for n in (i % (size * 9 // 10) for i in range(size))))
            results = [run(pw, f'http://127.0.0.1:{server.server_port}', path) for _ in range(3)]
            print(size, path.stat().st_size, {k:statistics.median(r[k] for r in results)
                                            for k in results[0]}, flush=True)
        server.shutdown()
