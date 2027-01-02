"""Cancellation and replay with real module workers and local-only fixtures."""
import json
import re
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from smoke_browser import launch
from playwright.sync_api import sync_playwright, expect


def smoke(page, origin):
    events, errors, unexpected = [], [], []
    page.on('pageerror', lambda error: errors.append(str(error)))

    def route_request(route):
        req = route.request
        if req.url == origin + '/api/events':
            events.append(req.post_data_json)
            route.fulfill(status=204)
        elif req.url.startswith(origin + '/') and req.method == 'GET' and 'SECRET' not in req.url:
            route.continue_()
        else:
            if req.method != 'GET' or 'SECRET' in req.url:
                unexpected.append(req.url)
            route.abort()

    def download(selector):
        with page.expect_download() as item:
            page.click(selector)
        return item.value.path().read_bytes()

    page.set_default_timeout(15000)
    page.route(re.compile(r"^https?://"), route_request)
    page.goto(origin)
    fixture = b'id,name,amount\n' + b''.join(
        f'{i}, SECRET ,=2+2\n'.encode() for i in range(100000))
    file = dict(name='SECRET.csv', mimeType='text/csv', buffer=fixture)
    page.set_input_files('#file-input', file)
    page.wait_for_selector('.stats-grid')
    page.click('[data-tab="history"]')
    page.click('[data-op="trim"]')
    page.click('#approve-repair')
    expect(page.locator('.history-step')).to_have_count(1)
    report = download('#save-report')
    assert b'SECRET' not in report
    plan = dict(version=1, operations=[dict(type='standardizeCase', column='name',
                                           mode='lower')] * 80)
    page.set_input_files('#recipe-input', dict(name='SECRET.json', mimeType='application/json',
                                               buffer=json.dumps(plan).encode()))
    page.click('#cancel-job')
    expect(page.locator('#notice')).to_contain_text('Cancelled')
    expect(page.locator('#repair-preview')).to_have_count(0)
    expect(page.locator('.history-step')).to_have_count(1)
    assert download('#save-report') == report
    cleaned = download('#export-btn')
    assert b"0,SECRET,'=2+2" in cleaned
    page.click('#undo-btn')
    assert b"0, SECRET ,'=2+2" in download('#export-btn')
    page.click('#redo-btn')
    assert download('#export-btn') == cleaned
    page.once("dialog", lambda dialog: dialog.accept())
    page.set_input_files('#file-input', dict(name='SECRET.csv', mimeType='text/csv',
                                             buffer=b'id\n'+b'1\n'*1000000))
    expect(page.locator('#notice')).to_contain_text('100,000')
    assert download('#save-report') == report
    page.click('#open-comparison')
    for side in ['previous', 'current']:
        page.set_input_files('#'+side+'-file', file)
    page.click('#sources button')
    page.check('#keys input[value="0"]')
    page.evaluate("""() => {
        document.querySelector('#run-comparison').click()
        document.querySelector('#cancel-diff').click()
    }""")
    expect(page.locator('#comparison-status')).to_contain_text('Cancelled')
    page.click('#sources button')
    page.check('#keys input[value="0"]')
    page.click('#run-comparison')
    expect(page.locator('#matches')).to_contain_text('100000')
    page.click('#exit-diff')
    assert download('#save-report') == report
    assert events.count({'event': 'csv_opened'}) == 1
    assert events.count({'event': 'clean_trim_whitespace'}) == 1
    assert all(e in [{'event': name} for name in
                     ['csv_opened', 'clean_trim_whitespace', 'csv_exported', 'repair_previewed',
                      'repair_applied', 'quality_report_requested', 'import_failed']] for e in events), events
    assert not unexpected and not errors, (unexpected, errors)


with ThreadingHTTPServer(('127.0.0.1', 0), partial(
        SimpleHTTPRequestHandler, directory='dist')) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    browser = launch(pw)
    smoke(browser.new_page(), f'http://127.0.0.1:{server.server_port}')
    browser.close()
    server.shutdown()
    print('Worker cancellation, recovery, exports and privacy passed')
