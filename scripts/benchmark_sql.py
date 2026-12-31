"""Three fresh Chromium launches per fixture. No production traffic."""

import re
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from statistics import median
from time import perf_counter

from benchmark_browser import monitor
from playwright.sync_api import sync_playwright


def trial(pw, origin, sales, groups, size):
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    page = browser.new_page()
    page.set_default_timeout(30000)
    page.route(
        "**/*",
        lambda r: (
            r.continue_()
            if r.request.url.startswith(origin + "/") and r.request.method == "GET"
            else r.abort()
        ),
    )
    page.goto(origin)
    samples = []
    stop = threading.Event()
    thread = threading.Thread(target=monitor, args=(stop, samples), daemon=True)
    thread.start()
    page.evaluate("""() => {
        window.tick=performance.now()
        window.gap=0
        setInterval(()=>{let t=performance.now(); gap=Math.max(gap,t-tick);tick=t},10)
    }""")
    stats = {}

    def start():
        page.evaluate("() => {gap=0;tick=performance.now()}")
        return perf_counter()

    def finish(name, begin):
        stats[name] = round((perf_counter() - begin) * 1000)
        page.wait_for_timeout(50)
        stats[name + "_gap"] = round(page.evaluate("gap"))

    begin = start()
    page.click("#open-sql")
    for name, body in (("sales", sales), ("groups_csv", groups)):
        page.fill("#sql-name", name)
        page.set_input_files(
            "#sql-file", {"name": "input.csv", "mimeType": "text/csv", "buffer": body}
        )
        page.wait_for_function(
            "n=>document.querySelector('#sql-schema').textContent.includes(n+' ·')",
            arg=name,
        )
    finish("open_import", begin)
    for name, sql in [
        (
            "join",
            "SELECT g.label, COUNT(*), SUM(CAST(s.amount AS INTEGER)) FROM sales s JOIN groups_csv g ON s.code=g.code GROUP BY g.label ORDER BY g.label",
        ),
        ("ordered", "SELECT * FROM sales ORDER BY CAST(amount AS INTEGER) DESC, rowid"),
    ]:
        page.fill("#sql-editor", sql)
        begin = start()
        page.click("#sql-run")
        page.wait_for_selector("#sql-results tbody tr")
        finish(name, begin)
        info = page.inner_text("#sql-info")
        stats[name + "_worker"] = int(re.search(r"(\d+) ms", info)[1])
        if name == "join":
            assert info.startswith("10 rows")
            assert (
                sum(
                    map(
                        int,
                        page.locator(
                            "#sql-results tbody td:nth-child(2)"
                        ).all_text_contents(),
                    )
                )
                == size - 100
            )
        else:
            assert ("Limit reached" in info) == (size > 10000)
            assert page.locator("#sql-results tbody tr").count() == 25
    stop.set()
    thread.join()
    browser.close()
    stats["peak_RSS_MiB"] = round(max(samples))
    return stats


with (
    ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory="dist")
    ) as server,
    sync_playwright() as pw,
):
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for size in (10000, 100000):
        sales = (
            "id,code,amount,note\n"
            + "".join(
                f'{i},{i % 100},{i % 997},"hello, {i}"\n' for i in range(size - 100)
            )
        ).encode()
        groups = (
            "code,label\n" + "".join(f"{i},group-{i % 10}\n" for i in range(100))
        ).encode()
        trials = [
            trial(pw, f"http://127.0.0.1:{server.server_port}", sales, groups, size)
            for _ in range(3)
        ]
        print(
            size,
            len(sales) + len(groups),
            {key: median(row[key] for row in trials) for key in trials[0]},
            flush=True,
        )
    server.shutdown()
