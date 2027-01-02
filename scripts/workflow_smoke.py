"""Local integration with the real workflow worker. No production requests."""

import json
import re
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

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

    def save(button):
        with page.expect_download() as download:
            page.click("#wf-" + button)
        return download.value.path().read_bytes()

    def upload(control, body):
        page.set_input_files(
            control, {"name": "SECRET.csv", "mimeType": "text/csv", "buffer": body}
        )

    def audit():
        assert page.evaluate(
            "document.querySelector('.flow .sql-body').scrollWidth<=document.querySelector('.flow .sql-body').clientWidth"
        )
        if os.environ.get("AXE_PATH"):
            issues = page.evaluate(
                "async()=> (await axe.run()).violations.map(v=>[v.id,v.nodes[0].target])"
            )
            assert not issues, issues

    page.click("#sample-btn")
    page.wait_for_selector("#export-btn")
    assert all("/workflows/" not in x for x in network)
    page.locator("#open-workflow").press("Enter")
    page.set_input_files("#wf-load", "tests/workflow/plan.json")
    expect(page.locator("#wf-list li")).to_have_count(6)
    upload("#wf-file", b"id,label\nx,y")
    page.click("#wf-run")
    expect(page.locator("#wf-status")).to_contain_text("drift")
    expect(page.locator("#wf-result")).to_be_hidden()
    upload("#wf-file", b"id,label\n1,A\n1,B")
    page.click("#wf-run")
    expect(page.locator("#wf-status")).to_contain_text("Rule 1 failed")
    page.set_input_files("#wf-file", "tests/workflow/input.csv")
    page.evaluate(
        """()=>{document.querySelector('#wf-run').click();document.querySelector('#wf-cancel').click()}"""
    )
    expect(page.locator("#wf-status")).to_contain_text("Cancelled")
    page.locator("#wf-run").press("Enter")
    expect(page.locator("#wf-heading")).to_be_focused()
    expect(page.locator("#wf-export")).to_be_disabled()
    audit()
    assert json.loads(save("report")) == json.loads(
        Path("tests/workflow/summary.json").read_text()
    )
    page.check("#wf-agree")
    assert b"'=SECRET" in save("export")
    assert json.loads(save("save")) == json.loads(
        Path("tests/workflow/plan.json").read_text()
    )
    page.select_option("#wf-kind", "standardizeCase")
    page.click("#wf-add")
    expect(page.locator("#wf-result")).to_be_hidden()
    page.get_by_label("Case for step1").select_option("lower")
    page.get_by_role("button", name="Move up step1").click()
    page.get_by_role("button", name="Remove step1").click()
    page.keyboard.press("Escape")
    expect(page.locator("#open-workflow")).to_be_focused()
    page.click("#open-formats")
    page.set_input_files(
        "#fmt-file",
        {
            "name": "SECRET.json",
            "mimeType": "application/json",
            "buffer": b'[{"id":9007199254740993,"label":"=SECRET"}]',
        },
    )
    page.check("#fmt-agree")
    page.click("#fmt-workflow")
    expect(page.locator("#wf-list li")).to_have_count(3)
    page.click("#wf-run")
    page.check("#wf-agree")
    assert b"9007199254740993" in save("export")
    page.keyboard.press("Escape")
    expect(page.locator(".bread")).to_contain_text("sample-customers.csv")
    assert "SECRET" not in str(events) + str(network)
    assert not errors, errors
    page.close()
    print(width, "workflows passed", flush=True)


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
