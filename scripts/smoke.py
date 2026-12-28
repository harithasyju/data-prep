"""Local-only Chromium smoke test. Requires Python Playwright and chromium."""
import json
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from playwright.sync_api import sync_playwright, expect


def smoke(page, origin):
    errors, events = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def intercept(route):
        request = route.request
        if request.url == origin + "/api/events":
            events.append(request.post_data_json)
            route.fulfill(status=204)
        elif request.url.startswith(origin + "/"):
            route.continue_()
        else:
            route.abort()

    page.route("**/*", intercept)
    page.set_default_timeout(5000)
    page.goto(origin)
    page.click("#sample-btn")
    page.click('[data-tab="table"]')
    page.fill("#table-search", "Maya")
    expect(page.locator("tbody tr")).to_have_count(1)
    page.click('[data-tab="columns"]')
    expect(page.locator(".column-card-grid")).to_contain_text("email")
    page.click('[data-op="dedupe"]')
    expect(page.locator("#repair-preview")).to_contain_text("10 → 9 rows")
    page.click("#cancel-repair")
    expect(page.locator("#undo-btn")).to_be_disabled()
    page.click('[data-op="dedupe"]')
    page.click("#approve-repair")
    page.click('[data-tab="history"]')
    expect(page.locator(".history-step")).to_have_count(1)
    page.click("#undo-btn")
    page.set_viewport_size({"width": 390, "height": 844})
    page.click('[data-op="dropcol"]')
    expect(page.locator("#repair-preview")).to_contain_text("Removed")
    assert page.locator("#repair-preview").evaluate("d => d.scrollWidth <= d.clientWidth")
    expect(page.locator("#approve-repair")).to_be_in_viewport()
    page.click("#cancel-repair")
    expect(page.locator("#redo-btn")).to_be_enabled()
    page.set_viewport_size({"width": 1280, "height": 800})
    page.click("#redo-btn")
    expect(page.locator(".history-step")).to_have_count(1)
    page.set_input_files("#file-input", {
        "name": "example.csv", "mimeType": "text/csv",
        "buffer": b'name,n\n Ada ,=1+1\n Ada ,=1+1\n'
    })
    expect(page.locator("#notice")).to_contain_text("2 rows loaded")
    page.click('[data-tab="forensics"]')
    expect(page.locator(".review")).to_contain_text("Hidden whitespace")
    page.select_option("#rule-kind", "unique")
    page.click("#add-rule button")
    expect(page.locator(".check")).to_contain_text("1 failed / 2 checked")
    page.click('[data-tab="history"]')

    def recipe(last):
        steps = [{"type": "trimWhitespace", "column": "*"}, last]
        page.set_input_files("#recipe-input", {
            "name": "steps.json", "mimeType": "application/json",
            "buffer": json.dumps({"version": 1, "operations": steps}).encode()
        })

    def download():
        with page.expect_download() as result:
            page.click("#export-btn")
        return result.value.path().read_bytes().decode("utf-8-sig")

    recipe({"type": "dropColumn", "column": "unknown"})
    expect(page.locator("#notice")).to_contain_text("Recipe step 2")
    expect(page.locator(".history-step")).to_have_count(0)
    assert download() == "name,n\r\n Ada ,'=1+1\r\n Ada ,'=1+1\r\n"
    recipe({"type": "removeDuplicates"})
    expect(page.locator("#repair-preview")).to_contain_text("1 failed / 2 checked → 0 failed / 1 checked")
    expect(page.locator("#repair-preview")).to_contain_text('" Ada "')
    page.keyboard.press("Escape")
    expect(page.locator(".history-step")).to_have_count(0)
    recipe({"type": "removeDuplicates"})
    page.click("#approve-repair")
    expect(page.locator(".history-step")).to_have_count(2)
    assert download() == "name,n\r\nAda,'=1+1\r\n"
    page.click("#undo-btn")
    expect(page.locator(".history-step")).to_have_count(1)
    page.click("#redo-btn")
    expect(page.locator(".history-step")).to_have_count(2)
    page.once("dialog", lambda dialog: dialog.accept())
    with page.expect_download() as raw:
        page.click("#export-raw")
    assert raw.value.path().read_bytes().endswith(b"Ada,=1+1\r\n")
    assert events.count({"event": "clean_trim_whitespace"}) == 1, events
    assert {"event": "clean_drop_column"} not in events
    assert events.count({"event": "clean_remove_duplicates"}) == 2
    assert all(list(payload) == ["event"] for payload in events)
    assert not errors, errors


with ThreadingHTTPServer(("127.0.0.1", 0), partial(
        SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = pw.chromium.launch(executable_path="/usr/bin/chromium")
    smoke(browser.new_page(), f"http://127.0.0.1:{server.server_port}")
    browser.close()
    server.shutdown()
    print("Chromium smoke passed")
