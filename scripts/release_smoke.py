"""Local integration with the isolated local data tools. No production requests."""

import json
import re
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import expect, sync_playwright
from smoke_browser import launch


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

    page.route(re.compile(r"^https?://"), intercept)
    page.goto(origin)
    if os.environ.get("AXE_PATH"):
        page.add_script_tag(path=os.environ["AXE_PATH"])

    def download(selector):
        with page.expect_download() as item:
            page.click(selector)
        return item.value.path().read_bytes()

    def upload(selector, ext, body):
        page.set_input_files(
            selector,
            {
                "name": "SECRET." + ext,
                "mimeType": "application/octet-stream",
                "buffer": body,
            },
        )

    page.locator("#open-formats").press("Enter")
    upload(
        "#fmt-file",
        "json",
        b'[{"id":9007199254740993,"label":" Alice"},{"id":2,"label":"=SECRET"}]',
    )
    # Wait for the worker response, distinguishing parse failure from worker startup.
    page.wait_for_function(
        "document.querySelector('#fmt-status').textContent !== 'Processing locally…'"
    )
    status = page.locator("#fmt-status").inner_text()
    assert not status.startswith("Worker unavailable")
    assert not status.startswith("Could not process")
    expect(page.locator("#fmt-preview")).to_be_visible()
    page.select_option("#fmt-output", "xlsx")
    workbook = download("#fmt-save")
    upload("#fmt-file", "xlsx", workbook)
    page.select_option("#fmt-sheet", "0")
    expect(page.locator("#fmt-preview")).to_contain_text("9007199254740993")
    expect(page.locator("#fmt-clean")).to_be_disabled()
    page.check("#fmt-agree")
    page.click("#fmt-clean")
    page.click('[data-tab="history"]')
    upload(
        "#recipe-input",
        "json",
        b'{"version":1,"operations":[],"operations":[{"type":"removeDuplicates"}]}',
    )
    expect(page.locator("#notice")).to_contain_text("Duplicate")
    page.click('[data-op="trim"]')
    page.click("#approve-repair")
    expect(page.locator(".history-step")).to_have_count(1)
    report = download("#save-report")
    assert b"Quality report v1" in report and b"SECRET" not in report
    page.click("#open-sql")
    page.click("#sql-current")
    expect(page.locator("#sql-schema")).to_contain_text("data1")
    page.fill("#sql-editor", "SELECT label FROM data1 WHERE id='9007199254740993'")
    page.click("#sql-run")
    expect(page.locator("#sql-results tbody td")).to_have_text("Alice")
    page.click("#sql-close")
    page.click("#open-formats")
    page.click("#fmt-current")
    page.check("#fmt-agree")
    page.click("#fmt-workflow")
    expect(page.locator("#wf-list li")).to_have_count(3)
    page.set_input_files("#wf-load", "tests/workflow/plan.json")
    expect(page.locator("#wf-list li")).to_have_count(6)
    page.click("#wf-run")
    expect(page.locator("#wf-heading")).to_be_focused()
    summary = json.loads(download("#wf-report"))
    assert [r["checked"] for r in summary["stages"][-2]["rules"]] == [2, 2]
    page.check("#wf-agree")
    csv = download("#wf-export")
    assert b"'=SECRET" in csv
    page.click("#wf-close")
    page.click("#open-comparison")
    upload("#previous-file", "csv", b"id,label\n9007199254740993,Alice\n2,old")
    upload("#current-file", "csv", csv)
    page.click("#sources button")
    page.check("#keys input[value='0']")
    page.click("#run-comparison")
    counts = json.loads(download('[data-format="json"]'))["counts"]
    assert counts["modified"] == counts["unchanged"] == 1
    assert events and all(set(payload) == {"event"} for payload in events)
    assert "SECRET" not in str(network) + str(events) + str(summary)
    assert not errors, errors
    page.close()
    print(width, "release journey passed", flush=True)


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
