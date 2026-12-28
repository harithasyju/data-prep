"""Isolated stress probe, never relaxes the production parser limits."""
import threading
from statistics import median
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright
from importlib import import_module

monitor = import_module("benchmark_browser").monitor

with ThreadingHTTPServer(('127.0.0.1', 0), partial(
        SimpleHTTPRequestHandler, directory='dist')) as server, sync_playwright() as pw:
    threading.Thread(target=server.serve_forever, daemon=True).start()
    for count in (100_000, 1_000_000):
        runs = []
        for _ in range(3):
            browser = pw.chromium.launch(executable_path='/usr/bin/chromium')
            page = browser.new_page()
            page.route('**/*', lambda r: r.continue_() if r.request.url.startswith(
                'http://127.0.0.1:') else r.abort())
            page.goto(f'http://127.0.0.1:{server.server_port}')
            samples = []
            stop = threading.Event()
            thread = threading.Thread(target=monitor, args=(stop, samples), daemon=True)
            thread.start()
            result = page.evaluate("""async count => {
                const engine=await import('/csv.js')
                const text='id,v\\n'+'1,x\\n'.repeat(count)
                const t=performance.now()
                try{
                  if(engine.parseCSV(text).rows.length!==count||count>100000)throw Error('unexpected acceptance')
                }catch(e){if(count<=100000||!e.message.includes('100,000'))throw e}
                const parseMs=performance.now()-t
                // Bypass file I/O only for this separate in-memory kernel stress test.
                const data={columns:['id','name','amount','region','date'],
                  rows:Array.from({length:count},(_,i)=>[String(i),' Person '+i+' ',String(i%500),'east','2024-02-29'])}
                const started=performance.now()
                const p=engine.profileData(data)
                if(p.rowCount!==count||p.duplicateRows!==0)throw Error('profile mismatch')
                return [parseMs,performance.now()-started]
            }""", count)
            stop.set()
            thread.join()
            runs.append(result+[max(samples)])
            browser.close()
        print(count, 'parser (1M rejected), synthetic profile ms, sampled peak Chromium RSS MiB',
              [round(median(col), 1) for col in zip(*runs)], flush=True)
    server.shutdown()
