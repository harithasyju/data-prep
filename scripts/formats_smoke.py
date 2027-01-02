"""Local integration with the real format adapters. No production requests."""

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

    def choose(ext, body):
        page.set_input_files(
            "#fmt-file",
            {
                "name": "SECRET." + ext,
                "mimeType": "application/octet-stream",
                "buffer": body,
            },
        )

    def save(ext):
        page.select_option("#fmt-output", ext)
        with page.expect_download() as result:
            page.click("#fmt-save")
        return result.value.path().read_bytes()

    page.click("#sample-btn")
    page.wait_for_selector("#export-btn")
    assert not any("/formats/" in u for u in network)
    page.click("#open-formats")
    page.click("#fmt-current")
    expect(page.locator("#fmt-title")).to_contain_text("CLEANED")
    choose("json", b'[{"x":1,"x":2}]')
    expect(page.locator("#fmt-status")).to_contain_text("Duplicate")
    body = b'[{"id":9007199254740993,"value":"=SECRET","flag":true},{"id":2,"value":"<img onerror=alert(1)>","flag":null}]'
    choose("json", body)
    expect(page.locator("#fmt-title")).to_contain_text("JSON")
    assert not page.locator("#fmt-preview img").count()
    assert not any("/vendor/" in u for u in network)
    assert save("json") == body
    assert save("jsonl").count(b"\n") == 2
    workbook = save("xlsx")
    data = save("parquet")
    choose("xlsx", workbook)
    expect(page.locator("#fmt-sheet")).to_be_visible()
    expect(page.locator("#fmt-preview")).to_be_hidden()
    page.select_option("#fmt-sheet", "0")
    expect(page.locator("#fmt-title")).to_contain_text("XLSX")
    expect(page.locator("#fmt-preview")).to_contain_text("=SECRET")
    choose("parquet", data)
    expect(page.locator("#fmt-title")).to_contain_text("PARQUET")
    assert save("json") == body
    expect(page.locator("#fmt-clean")).to_be_disabled()
    assert page.evaluate(
        "document.querySelector('.sql-body').scrollWidth<=document.querySelector('.sql-body').clientWidth"
    )
    if os.environ.get("AXE_PATH"):
        issues = page.evaluate(
            "async()=> (await axe.run()).violations.map(v=>[v.id,v.nodes[0].target])"
        )
        assert not issues, issues
    page.check("#fmt-agree")
    page.click("#fmt-sql")
    expect(page.locator("#sql-schema")).to_contain_text("data1")
    page.fill("#sql-editor", "SELECT id FROM data1")
    page.click("#sql-run")
    expect(page.locator("#sql-results")).to_contain_text("9007199254740993")
    page.keyboard.press("Escape")
    page.click("#open-formats")
    choose("json", body)
    page.check("#fmt-agree")
    page.on("dialog", lambda d: d.accept())
    page.click("#fmt-clean")
    expect(page.locator(".bread")).to_contain_text("converted.csv")
    with page.expect_download() as saved:
        page.click("#export-btn")
    assert b"'=SECRET" in saved.value.path().read_bytes()
    assert "SECRET" not in str(network) + str(events)
    assert not errors, errors
    page.close()
    print(width, "formats passed", flush=True)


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
