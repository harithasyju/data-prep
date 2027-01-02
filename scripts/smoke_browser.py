"""Select an installed Playwright browser explicitly, without fallback."""

import os
import shutil


def launch(pw):
    name = os.environ.get("DATAPREP_BROWSER", "chromium")
    if name == "chromium":
        browser = pw.chromium.launch(
            executable_path=None
            if os.getenv("DATAPREP_BUNDLED")
            else shutil.which("chromium")
        )
    elif name == "webkit":
        browser = pw.webkit.launch()
    elif name == "firefox":
        browser = pw.firefox.launch()
    elif name in ("chrome", "msedge"):
        browser = pw.chromium.launch(channel=name)
    else:
        raise ValueError("Choose chromium, chrome, firefox, webkit or msedge")
    print(name, browser.version)
    return browser
