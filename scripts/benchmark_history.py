"""Measure the memory impact of retaining a 30-step preview."""
import json
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from statistics import median

from playwright.sync_api import sync_playwright
from benchmark_browser import monitor


def run(pw, origin, fixture, plan):
    browser = pw.chromium.launch(executable_path='/usr/bin/chromium')
    stop = threading.Event()
    samples = []
    thread = threading.Thread(target=monitor, args=(stop, samples), daemon=True)
    thread.start()
    page = browser.new_page()
    page.route('**/*', lambda r: r.continue_() if
               r.request.url.startswith(origin + '/') and r.request.method == 'GET' else r.abort())
    page.goto(origin)
    page.set_input_files('#file-input', dict(name='fixture.csv', mimeType='text/csv', buffer=fixture))
    page.click('[data-tab="history"]')
    page.set_input_files('#recipe-input', dict(name='plan.json', mimeType='application/json',
                                               buffer=json.dumps(plan).encode()))
    page.wait_for_selector('#approve-repair', timeout=90000)
    page.click('#approve-repair')
    page.wait_for_function("document.querySelectorAll('.history-step').length===30")
    stop.set()
    thread.join()
    browser.close()
    return max(samples)


with ThreadingHTTPServer(('127.0.0.1', 0), partial(
        SimpleHTTPRequestHandler, directory='dist')) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    fixture = b'id,name,amount,region,group\n' + b''.join(
        f'{i},Person {i},10,east,A\n'.encode() for i in range(100000))
    plan = dict(version=1, operations=[
        dict(type='standardizeCase', column='name', mode='upper' if i % 2 else 'lower')
        for i in range(30)])
    print('30-step median peak RSS MiB', round(median(
        run(pw, f'http://127.0.0.1:{server.server_port}', fixture, plan) for _ in range(3))))
    server.shutdown()
