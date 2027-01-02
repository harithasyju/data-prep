"""Local integration with the real SQL WASM module. No production requests."""

import csv
import io
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import expect, sync_playwright
from smoke_browser import HTTP_REQUESTS, launch


def exercise(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 800})
    page.set_default_timeout(15000)
    network, events, errors = [], [], []
    page.on("pageerror", lambda e: errors.append(str(e)))

    def intercept(route):
        r = route.request
        network.append(r.url)
        if r.url == origin + "/api/events":
            events.append(r.post_data_json)
            route.fulfill(status=204)
        elif r.url.startswith(origin + "/") and r.method == "GET":
            route.continue_()
        else:
            route.abort()

    page.route(HTTP_REQUESTS, intercept)
    page.goto(origin)
    if os.environ.get("AXE_PATH"):
        page.add_script_tag(path=os.environ["AXE_PATH"])

    def audit():
        assert page.evaluate("""['.sql-dialog','.sql-body'].every(s=>{
          let e=document.querySelector(s); return e.scrollWidth<=e.clientWidth
        })""")
        if os.environ.get("AXE_PATH"):
            issues = page.evaluate(
                "async()=> (await axe.run()).violations.map(v=>[v.id,v.nodes[0].target])"
            )
            assert not issues, issues

    def source(name, data):
        page.fill("#sql-name", name)
        page.set_input_files(
            "#sql-file", {"name": "SECRET.csv", "mimeType": "text/csv", "buffer": data}
        )

    def add(name, data):
        source(name, data)
        expect(page.locator("#sql-schema")).to_contain_text(name + " ·")
        expect(page.locator("#sql-run")).to_be_enabled()

    def run(sql, error=False):
        page.fill("#sql-editor", sql)
        page.locator("#sql-editor").press("Control+Enter")
        expect(page.locator("#sql-run")).to_be_enabled()
        if error:
            expect(page.locator("#sql-results")).to_be_hidden()
            expect(page.locator("#sql-message")).to_contain_text("retry")
            return None
        expect(page.locator("#sql-results")).to_be_visible()
        return page.locator("#sql-results tbody tr").evaluate_all(
            "rows=>rows.map(r=>Array.from(r.cells,c=>c.textContent))"
        )

    def export():
        with page.expect_download() as saved:
            page.click("#sql-export")
        return saved.value.path().read_bytes()

    page.set_input_files(
        "#file-input",
        {
            "name": "SECRET.csv",
            "mimeType": "text/csv",
            "buffer": b"id,name\n001, SECRET \n001, SECRET \n002, Lin ",
        },
    )
    page.click('[data-op="trim"]')
    page.click("#approve-repair")
    expect(page.locator("#undo-btn")).to_be_enabled()
    assert not any("/sql/" in u or ".wasm" in u for u in network)
    expect(page.locator(".stats-grid")).to_be_visible()
    page.wait_for_function(
        "async()=> (await import('./telemetry.js')).deliveryCounts().acknowledged===3"
    )
    prior = events.copy()
    page.locator("#open-sql").press("Enter")
    expect(page.locator("#sql-close")).to_be_focused()
    audit()
    page.fill("#sql-name", "people")
    page.click("#sql-current")
    expect(page.locator("#sql-schema")).to_contain_text("people · 3 rows")
    assert run("SELECT DISTINCT name FROM people ORDER BY name") == [
        ["Lin"],
        ["SECRET"],
    ]
    add("sales", b"id,amount,amount,ID\n001,3,x,y\n002,,x,y\n002,2,x,y")
    expect(page.locator("#sql-schema")).to_contain_text("ID (2)")
    assert run("""WITH totals AS (SELECT id, SUM(CAST(amount AS INTEGER)) AS n
        FROM sales GROUP BY id) SELECT DISTINCT p.name, t.n FROM people p
        JOIN totals t ON p.id=t.id WHERE t.n>=2 ORDER BY t.n DESC""") == [
        ["SECRET", "3"],
        ["Lin", "2"],
    ]
    expect(page.locator("#sql-results thead")).to_contain_text("INTEGER")
    assert run("SELECT amount FROM sales WHERE amount IS NULL") == [["NULL"]]
    assert run("SELECT * FROM sales WHERE 0") == []
    for sql in [
        "SELECT no_such FROM people",
        "SELECT * FROM sqlite_master",
        "SELECT load_extension('SECRET')",
        "SELECT * FROM pragma_table_info('people')",
        "WITH t AS (SELECT 1) DELETE FROM people",
        "SELECT 1; DELETE FROM people",
        "SELECT ?",
        "SELECT x'41'",
    ]:
        run(sql, True)
    assert run("SELECT COUNT(*) FROM people") == [["3"]]
    source("broken", b'id\n"unclosed')
    expect(page.locator("#sql-message")).to_contain_text("Unclosed")
    assert run("SELECT COUNT(*) FROM people") == [["3"]]
    result = run("""SELECT '=2+2' AS "+header", 9007199254740993 AS exact,
        '<img src=x>' AS value, NULL AS absent, date('2025-02-01') AS day""")
    assert result == [["=2+2", "9007199254740993", "<img src=x>", "NULL", "2025-02-01"]]
    expect(page.locator("#sql-results img")).to_have_count(0)
    data = export()
    assert list(csv.reader(io.StringIO(data.decode("utf-8-sig")))) == [
        ["'+header", "exact", "value", "absent", "day"],
        ["'=2+2", "9007199254740993", "<img src=x>", "", "2025-02-01"],
    ]
    add("reopened", data)
    assert run("SELECT * FROM reopened") == [
        ["'=2+2", "9007199254740993", "<img src=x>", "NULL", "2025-02-01"]
    ]
    add("large", b"id\n" + b"".join(f"{i}\n".encode() for i in range(12000)))
    assert len(run("SELECT * FROM large ORDER BY rowid")) == 25
    expect(page.locator("#sql-info")).to_contain_text("Limit reached")
    page.click("#sql-next")
    expect(page.locator("#sql-page")).to_contain_text("Page 2 of 400")
    expect(page.locator("#sql-results tbody td").first).to_have_text("25")
    assert len(export().splitlines()) == 10001
    history_count = page.locator("#sql-history option").count()
    assert 1 < history_count <= 16
    audit()
    page.fill("#sql-editor", "SELECT count(*) FROM large a,large b,large c")
    page.click("#sql-run")
    expect(page.locator("#sql-message")).to_contain_text("Running query")
    page.click("#sql-cancel")
    expect(page.locator("#sql-message")).to_contain_text("Cancelled")
    assert run("SELECT count(*) FROM large") == [["12000"]]
    page.keyboard.press("Escape")
    expect(page.locator(".sql-dialog")).to_have_count(0)
    expect(page.locator("#open-sql")).to_be_focused()
    page.click("#open-sql")
    expect(page.locator("#sql-history option")).to_have_count(1)
    expect(page.locator("#sql-run")).to_be_disabled()
    page.route("**/sql/vendor/sqlite3.wasm", lambda route: route.abort())
    source("retry", b"id\n1")
    expect(page.locator("#sql-message")).to_contain_text("Try adding a table again")
    page.unroute("**/sql/vendor/sqlite3.wasm")
    add("retry", b"id\n1")
    assert run("SELECT * FROM retry") == [["1"]]
    page.click("#sql-close")
    assert events == prior and all("SECRET" not in url for url in network)
    page.click("#undo-btn")
    with page.expect_download() as saved:
        page.click("#export-btn")
    assert b"001, SECRET " in saved.value.path().read_bytes()
    assert not errors, errors
    page.close()
    print(width, "SQL smoke passed", flush=True)


if __name__ == "__main__":
    with (
        ThreadingHTTPServer(
            ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory="dist")
        ) as server,
        sync_playwright() as pw,
    ):
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = launch(pw)
        for width in (1280, 320):
            exercise(browser, f"http://127.0.0.1:{server.server_port}", width)
        browser.close()
        server.shutdown()
