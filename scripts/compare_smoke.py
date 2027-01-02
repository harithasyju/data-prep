"""Exercise the built comparison workspace with local fixtures and intercepted HTTP."""
import json
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from smoke_browser import HTTP_REQUESTS, launch
from playwright.sync_api import sync_playwright, expect


def smoke(page, origin):
    errors, sent = [], []
    page.on("pageerror", lambda error: errors.append(str(error)))

    def intercept(route):
        request = route.request
        if request.method != "GET" or "SECRET" in request.url:
            sent.append(request.url)
            route.abort()
        elif request.url.startswith(origin + "/"):
            route.continue_()
        else:
            route.abort()

    def upload(selector, text):
        page.set_input_files(selector, {"name": "SECRET.csv", "mimeType": "text/csv",
                                        "buffer": text.encode()})

    def export(fmt):
        with page.expect_download() as result:
            page.click(f'[data-format="{fmt}"]')
        return result.value.path().read_bytes().decode("utf-8-sig")

    page.route(HTTP_REQUESTS, intercept)
    page.set_default_timeout(5000)
    page.goto(origin)
    page.click("#open-comparison")
    upload("#previous-file", 'id,name\n"broken')
    upload("#current-file", "id,label\n2,B\n1,=SECRET\n3,C\n3,D\n4,")
    page.click("#sources button")
    expect(page.locator("#comparison-status")).to_contain_text("Unclosed")
    upload("#previous-file", 'id,name\n1,<img src=x>\n2,B\n3,C\n5,E')
    rule = {"kind": "dataprep-contract", "version": 1, "rules": [{"column": "label", "kind": "required"}]}
    page.set_input_files("#comparison-contract", {"name": "rules.json", "mimeType": "application/json",
                                                   "buffer": json.dumps(rule).encode()})
    page.click("#sources button")
    expect(page.locator("#run-comparison")).to_be_disabled()
    assert page.locator("#settings select").input_value() == ""
    page.select_option("#settings select", "1")
    page.check("#keys input[value='0']")
    page.click("#run-comparison")
    expect(page.locator("#records")).to_contain_text("<img src=x>")
    expect(page.locator("#records img")).to_have_count(0)
    expect(page.locator(".quality-grid")).to_contain_text("Inactive")
    summary = json.loads(export("json"))
    assert summary["settings"]["renames"] == [["name", "label"]]
    assert summary["counts"]["modified"] == 1 and summary["counts"]["moved"] == 2
    assert summary["counts"]["ambiguous"] == 1 and summary["counts"]["duplicate"] == 2
    assert summary["current"]["failedRules"] == 1
    assert "SECRET" not in json.dumps(summary) + export("txt")
    page.select_option("#diff-filter", "modified")
    page.fill("#diff-search", "secret")
    expect(page.locator("#matches")).to_have_text("1–1 of 1")
    assert "'=SECRET" in export("csv")
    page.fill("#diff-search", "absent")
    expect(page.locator("#matches")).to_have_text("No matching records")
    page.set_viewport_size({"width": 390, "height": 844})
    page.fill("#diff-search", "")
    expect(page.locator("#records")).to_contain_text("SECRET")
    assert page.locator(".comparison .review-scroll").evaluate("el => el.scrollWidth <= el.clientWidth")
    page.click("#exit-diff")
    expect(page.locator("#sample-btn")).to_be_visible()
    contents = "id,part\n" + "".join(f"1,{i}\n" for i in range(12))
    page.click("#open-comparison")
    upload("#previous-file", contents)
    upload("#current-file", contents)
    page.click("#sources button")
    page.check("#keys input[value='0']")
    page.check("#keys input[value='1']")
    page.click("#run-comparison")
    expect(page.locator("#matches")).to_have_text("1–10 of 12")
    page.click("#forward-page")
    expect(page.locator("#matches")).to_have_text("11–12 of 12")
    expect(page.locator("#records article")).to_have_count(2)
    page.keyboard.press("Escape")
    assert not sent, sent
    assert not errors, errors


with ThreadingHTTPServer(("127.0.0.1", 0), partial(
        SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = launch(pw)
    smoke(browser.new_page(), f"http://127.0.0.1:{server.server_port}")
    browser.close()
    server.shutdown()
    print("Comparison smoke passed")
