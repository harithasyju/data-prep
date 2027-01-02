"""Probe local synthetic file reads with and without Playwright routing."""

import tempfile
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from playwright.sync_api import sync_playwright
from smoke_browser import launch

PROBE = """
self.onmessage=async ({data})=>{
  const tests=[
    ()=>data.arrayBuffer(),
    ()=>new FileReaderSync().readAsArrayBuffer(data),
    ()=>new Blob(['test']).arrayBuffer(),
    ()=>import('./helper.js')
  ]
  for (const test of tests) {
    try {await test();postMessage('ok')}
    catch(e){postMessage(e.name)}
  }
}
"""
with tempfile.TemporaryDirectory() as root, sync_playwright() as pw:
    Path(root, "index.html").write_text("<title>Local test</title>")
    Path(root, "test.js").write_text(PROBE)
    Path(root, "helper.js").write_text("export const loaded=true")
    with ThreadingHTTPServer(
        ("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=root)
    ) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        browser = launch(pw)
        for intercept in (False, True):
            page = browser.new_page()
            origin = f"http://127.0.0.1:{server.server_port}"
            blocked = []

            def route(r, origin=origin, blocked=blocked):
                if r.request.url.startswith(origin + "/"):
                    r.continue_()
                else:
                    blocked.append(r.request.url.startswith("blob:"))
                    r.abort()

            if intercept:
                page.route("**/*", route)
            page.goto(origin)
            result = page.evaluate("""()=>new Promise(resolve=>{
              const w=new Worker('./test.js',{type:'module'})
              const results=[]
              w.onmessage=e=>{results.push(e.data);if(results.length===4)resolve(results)}
              w.onerror=()=>resolve(['startup'])
              w.postMessage(new File(['test'],'sample.csv'))
              setTimeout(()=>resolve([...results,'timeout']),5000)
            })""")
            print(
                f"::notice::worker test routed={intercept} blob blocks={sum(blocked)} results={result}",
                flush=True,
            )
            page.close()
        browser.close()
        server.shutdown()
