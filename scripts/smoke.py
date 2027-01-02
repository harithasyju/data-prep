"""Local-only Chromium smoke test. Requires Python Playwright and chromium."""
import hashlib
import json
import threading
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from functools import partial
from smoke_browser import HTTP_REQUESTS, launch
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

    page.route(HTTP_REQUESTS, intercept)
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
    page.click("#open-comparison")
    page.click("#exit-diff")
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
    page.once("dialog", lambda dialog: dialog.accept())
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
    def artifact(button):
        with page.expect_download() as saved:
            page.click(button)
        return saved.value.path().read_text()

    def upload(button, doc):
        with page.expect_file_chooser() as chooser:
            page.click(button)
        chooser.value.set_files({"name": "settings.json", "mimeType": "application/json",
                                 "buffer": json.dumps(doc).encode()})

    plan = json.loads(artifact("#save-pipeline"))
    assert plan["columns"] == ["name", "n"]
    report = artifact("#save-report")
    assert "Ada" not in report and "example.csv" not in report
    assert hashlib.sha256(b'{"columns":["name","n"],"rows":[["Ada","=1+1"]]}').hexdigest() in report
    page.click("#undo-btn")
    assert "Remove duplicates" not in artifact("#save-report")
    page.click("#redo-btn")
    assert artifact("#save-report") == report
    page.click('[data-tab="forensics"]')
    page.select_option("#rule-kind", "allowed")
    page.fill("#allowed-list", '["Ada"]')
    page.click("#add-rule button")
    rules = json.loads(artifact("#save-contract"))
    assert len(rules["rules"]) == 2
    page.once("dialog", lambda dialog: dialog.accept())
    page.set_input_files("#file-input", {"name": "other.csv", "mimeType": "text/csv",
                                         "buffer": b"name,n\n Ada ,2\n Ada ,2"})
    expect(page.locator("#notice")).to_contain_text("2 rows loaded")
    page.click('[data-tab="forensics"]')
    upload("#load-contract", {**rules, "version": 2})
    expect(page.locator("#notice")).to_contain_text("contract v1")
    expect(page.locator(".check")).to_have_count(0)
    upload("#load-contract", rules)
    expect(page.locator("#apply-contract")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".check")).to_have_count(0)
    upload("#load-contract", rules)
    expect(page.locator("#apply-contract")).to_be_visible()
    page.click("#apply-contract")
    expect(page.locator(".check")).to_have_count(2)
    page.click('[data-tab="history"]')
    upload("#load-pipeline", {**plan, "columns": ["renamed", "n"]})
    expect(page.locator("#pipeline-status")).to_contain_text("Possible rename")
    expect(page.locator(".history-step")).to_have_count(0)
    upload("#load-pipeline", {**plan, "operations": [
        {"type": "renameColumn", "column": "name", "value": "label"},
        {"type": "dropColumn", "column": "name"}]})
    expect(page.locator("#pipeline-status")).to_contain_text('was renamed to "label"')
    expect(page.locator("#repair-preview")).to_have_count(0)
    expect(page.locator("#undo-btn")).to_be_disabled()
    upload("#load-pipeline", plan)
    expect(page.locator("#repair-preview")).to_contain_text("All input headers match")
    page.click("#cancel-repair")
    expect(page.locator("#undo-btn")).to_be_disabled()
    assert "No transformations" in artifact("#save-report")
    upload("#load-pipeline", plan)
    page.click("#approve-repair")
    expect(page.locator(".history-step")).to_have_count(2)
    assert download() == "name,n\r\nAda,2\r\n"
    assert all(list(payload) == ["event"] for payload in events)
    # The history already contains two approved operations. A further 99
    # permitted edits must trigger an archive warning without truncating it.
    edits = [{"type":"standardizeCase","column":"name","mode":"upper"}] * 99
    page.set_input_files("#recipe-input", {
        "name":"long.json","mimeType":"application/json",
        "buffer":json.dumps({"version":1,"operations":edits}).encode(),
    })
    page.click("#approve-repair")
    expect(page.locator(".history-step")).to_have_count(101)
    warnings = []
    def approve_archive(dialog):
        warnings.append(dialog.message)
        dialog.accept()

    page.once("dialog", approve_archive)
    archive = json.loads(artifact("#export-recipe"))
    assert len(archive["operations"]) == 101
    assert len(warnings) == 1 and "non-replayable" in warnings[0]
    assert not errors, errors


with ThreadingHTTPServer(("127.0.0.1", 0), partial(
        SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = launch(pw)
    smoke(browser.new_page(), f"http://127.0.0.1:{server.server_port}")
    browser.close()
    server.shutdown()
    print("smoke passed")
