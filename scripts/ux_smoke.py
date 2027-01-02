"""Run against the built site. Set AXE_PATH to a local axe.min.js for WCAG checks."""
import os
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright, expect
from smoke_browser import HTTP_REQUESTS, launch


def exercise(browser, origin, width):
    page = browser.new_page(viewport={"width": width, "height": 800}, reduced_motion="reduce")
    page.set_default_timeout(5000)
    page.route(HTTP_REQUESTS, lambda r: r.fulfill(status=204) if r.request.url == origin + "/api/events"
               else r.continue_() if r.request.url.startswith(origin + "/") else r.abort())
    page.goto(origin)
    axe = os.environ.get("AXE_PATH")
    if axe:
        page.add_script_tag(path=axe)
    failures = []

    def check(name):
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (width, name)
        if axe:
            issues = page.evaluate("""async () => (await axe.run()).violations.map(
              v => [v.id, v.nodes.map(n => n.target)])""")
            if issues:
                failures.append((width, name, issues))
        print(width, name, flush=True)
        if folder := os.environ.get("UX_SCREENSHOTS"):
            page.screenshot(path=f"{folder}/{width}-{name}.png")

    def activate(selector):
        page.locator(selector).press("Enter")

    check("welcome")
    expect(page.locator("#sample-btn")).to_be_in_viewport()
    page.keyboard.press("Tab")
    expect(page.locator(".skip")).to_be_focused()
    activate("#help")
    check("help")
    page.keyboard.press("Escape")
    expect(page.locator("#help")).to_be_focused()
    with page.expect_file_chooser():
        page.locator("#drop-zone").press("Space")
    activate("#sample-btn")
    expect(page.locator("main h1")).to_be_focused()
    check("overview")
    if width <= 720:
        activate(".back-nav")
        expect(page.locator("#workspace-nav")).to_be_focused()
    activate("#preview-duplicates")
    expect(page.locator("#cancel-repair")).to_be_focused()
    expect(page.locator("#repair-preview")).to_contain_text("10 → 9 rows")
    check("preview")
    page.keyboard.press("Escape")
    expect(page.locator("#preview-duplicates")).to_be_focused()
    expect(page.locator("#undo-btn")).to_be_disabled()
    expect(page.locator("#notice")).to_contain_text("No changes applied")
    activate("#preview-duplicates")
    activate("#approve-repair")
    expect(page.locator("#undo-btn")).to_be_enabled()
    with page.expect_download() as saved:
        activate("#export-btn")
    assert len(saved.value.path().read_bytes().splitlines()) == 10
    page.once("dialog", lambda d: d.dismiss())
    page.set_input_files("#file-input", dict(name="new.csv", mimeType="text/csv", buffer=b"a\nb"))
    expect(page.locator("#undo-btn")).to_be_enabled()
    for section in ("validation", "pipelines", "reports", "cleaning"):
        activate(f'[data-jump="{section}"]')
        expect(page.locator("#" + section)).to_be_focused()
        check(section)
    for tab in ("columns", "table"):
        activate(f'[data-tab="{tab}"]')
        expect(page.locator("main h1")).to_be_focused()
        check(tab)
    activate("#open-comparison")
    for side, value in (("previous", "old"), ("current", "<img src=x>")):
        page.set_input_files(f"#{side}-file", dict(name="test.csv", mimeType="text/csv",
                             buffer=f"id,text\n1,{value}".encode()))
    activate("#sources button")
    page.check("#keys input[value='0']")
    activate("#run-comparison")
    expect(page.locator("#records")).to_contain_text("Changed")
    expect(page.locator("#records img")).to_have_count(0)
    page.locator("#records").scroll_into_view_if_needed()
    check("results")
    page.keyboard.press("Escape")
    page.reload()
    transfer = page.evaluate_handle("""() => {
      const d = new DataTransfer()
      d.items.add(new File(['name\\n<img src=x>'], 'demo.csv'))
      return d
    }""")
    page.dispatch_event("#drop-zone", "drop", {"dataTransfer": transfer})
    expect(page.locator("tbody")).to_contain_text("<img src=x>")
    expect(page.locator("tbody img")).to_have_count(0)
    # A literal star is a valid header but is reserved in version 1 recipes.
    page.reload()
    page.set_input_files("#file-input", dict(name="star.csv", mimeType="text/csv",
                         buffer=b"*,other\nA,\nB,x"))
    activate('[data-op="dropselected"]')
    expect(page.locator("#notice")).to_contain_text("Rename the * column")
    expect(page.locator("#notice")).to_have_attribute("role", "status")
    expect(page.locator("#repair-preview")).to_have_count(0)
    expect(page.locator("#undo-btn")).to_be_disabled()
    activate('[data-op="dropall"]')
    expect(page.locator("#repair-preview")).to_contain_text("2 → 1 rows")
    activate("#cancel-repair")
    # The close event removes the old dialog asynchronously. Its buttons
    # still match by ID until then, even though it is no longer open.
    expect(page.locator("#repair-preview")).to_have_count(0)

    # Dropping the first column leaves a real, empty record. Download and reopen it.
    activate('[data-op="dropcol"]')
    activate("#approve-repair")
    expect(page.locator("#undo-btn")).to_be_enabled()
    with page.expect_download() as export:
        activate("#export-btn")
    csv = export.value.path().read_bytes()
    page.reload()
    page.set_input_files("#file-input", dict(name="again.csv", mimeType="text/csv", buffer=csv))
    expect(page.locator("tbody tr")).to_have_count(2)
    page.close()
    return failures


with ThreadingHTTPServer(("127.0.0.1", 0), partial(
        SimpleHTTPRequestHandler, directory="dist")) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = launch(pw)
    issues = []
    for width in (1280, 360, 320):
        issues.extend(exercise(browser, f"http://127.0.0.1:{server.server_port}", width))
    browser.close()
    server.shutdown()
    assert not issues, issues
    print("UX smoke passed", "with axe" if os.environ.get("AXE_PATH") else "without axe")
