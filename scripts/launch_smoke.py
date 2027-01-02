"""Exercise public guides and offline event delivery against an isolated local build."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright, expect
from smoke_browser import HTTP_REQUESTS, launch


def verify(browser, origin):
    page = browser.new_page()
    page.set_default_timeout(5000)
    payloads, errors, violations = [], [], []
    page.on("pageerror", lambda _: errors.append("page error"))

    def intercept(route):
        req = route.request
        if req.url == origin + "/api/events":
            payloads.append((req.post_data_json, req.headers))
            if len(payloads) % 2:
                route.abort()
            else:
                route.fulfill(status=503)
        elif req.url.startswith(origin + "/") and req.method == "GET":
            route.continue_()
        else:
            route.abort()

    page.route(HTTP_REQUESTS, intercept)
    for width in (1280, 320):
        page.set_viewport_size({"width": width, "height": 800})
        for slug in ("case-study", "tools/csv-cleaner", "tools/csv-missing-values",
                     "tools/remove-duplicate-csv-rows", "tools/trim-csv-whitespace"):
            page.goto(f"{origin}/{slug}.html")
            expect(page.locator("main h1")).to_have_count(1)
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), slug
            if os.environ.get("AXE_PATH"):
                page.add_script_tag(path=os.environ["AXE_PATH"])
                issues = page.evaluate("async()=> (await axe.run()).violations.map(v=>v.id)")
                if issues:
                    violations.append((width, slug, issues))
    page.context.add_cookies([{"name": "test", "value": "SECRET", "url": origin}])
    page.goto(origin + "/?test=SECRET")
    page.set_input_files("#file-input", dict(name="SECRET.csv", mimeType="text/csv",
                         buffer=b"SECRET_HEADER,n\nSECRET_VALUE,1\nSECRET_VALUE,1"))
    page.click("#preview-duplicates")
    page.click("#cancel-repair")
    expect(page.locator("#undo-btn")).to_be_disabled()
    page.click("#preview-duplicates")
    page.click("#approve-repair")
    expect(page.locator("#undo-btn")).to_be_enabled()
    page.evaluate("""() => {
      window.savedCreate = URL.createObjectURL
      URL.createObjectURL = () => {throw Error('SECRET')}
    }""")
    page.click("#export-btn")
    expect(page.locator("#notice")).to_contain_text("Could not start download")
    expect(page.locator("#notice")).not_to_contain_text("SECRET")
    page.evaluate("() => URL.createObjectURL = window.savedCreate")
    with page.expect_download() as result:
        page.click("#export-btn")
    assert result.value.failure() is None
    assert result.value.path().read_bytes().count(b"SECRET_VALUE") == 1
    page.click('[data-jump="reports"]')
    with page.expect_download() as report:
        page.click("#save-report")
    assert b"SECRET" not in report.value.path().read_bytes()
    page.wait_for_function("""async () => (await import('./telemetry.js')).deliveryCounts().unconfirmed === 9""")
    expected = ["csv_opened", "repair_previewed", "repair_cancelled", "repair_previewed",
                "repair_applied", "clean_remove_duplicates", "download_failed",
                "csv_exported", "quality_report_requested"]
    assert sorted(p["event"] for p, _ in payloads) == sorted(expected)
    for payload, headers in payloads:
        assert list(payload) == ["event"]
        assert "cookie" not in headers and "referer" not in headers
        assert "SECRET" not in str(headers)
    assert not errors
    assert not violations, violations
    page.close()


with ThreadingHTTPServer(("127.0.0.1", 0), partial(
        SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = launch(pw)
    verify(browser, f"http://127.0.0.1:{server.server_port}")
    browser.close()
    server.shutdown()
    print("Public pages, analytics outage and download recovery passed")
