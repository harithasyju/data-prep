# Phase 6 UX and accessibility review

## Audit and priorities

Baseline was merged main efbb747. I built the static site, inspected the template and worker boundaries, and exercised the landing page, sample overview, Forensics and duplicate preview in headless Chromium at 1280×800 and 360×800. External resources were blocked. The app replaces the workspace DOM when a view or revision changes. That made restoring context after navigation as important as the visual changes.

| Before | Implemented state |
|---|---|
| The main sample button was below the first desktop viewport. Loading it could leave the user looking at the bottom of the workspace. | A native upload button supports drop, click, Space and Enter. The adjacent sample explains the first repair. Loading focuses the overview heading. |
| Validation required discovering the rule editor inside Forensics. Pipelines and reports lived under History. The narrow sidebar scrolled sideways. | A single navigation component exposes all three destinations and cleaning tools. Shortcuts focus the section once its worker result is ready. A two-column menu and fixed Menu link support small screens. History and Forensics remain available. |
| The user could replace an active file without a warning. Undo depth was hard to discover. | Replacement requires confirmation. Help explains the 30-step limit and session loss. The overview shows the approved step count. Cancellation announces that the preview was discarded. |
| A preview showed changes but its scroll region could not be reached with the keyboard on mobile. Changes in comparison relied on shading. | Focusable scroll regions, visible focus, explicit before and after values, a Changed label, and explanations of absent versus empty fields. Counts and warnings still come from the existing engine. |
| History repeated a generic status for every step. | Each approved step shows affected records and input/output row counts. Report guidance explains the baseline and excludes pending previews. |
| Help was a footer privacy notice. | Header Help and the footer open the same named dialog with file troubleshooting, local processing, aggregate telemetry, export risks and recovery advice. Static guide links remain crawlable. |

The welcome template lives in onboarding.js. Navigation and focus handoff stay with the app render cycle. Shared CSS properties define muted text, brand, surfaces and borders. The UI uses native buttons and dialogs. Existing worker messages, analytics event names, export paths and approval checks remain in place. No new runtime dependencies.

## Reproduce

Use Python Playwright and installed Chromium. Run these commands at repository root. The optional axe install is outside the project. The smoke script accepts a local axe bundle and never downloads scripts into the application.

```bash
npm run build
npm test
for suite in smoke compare_smoke reliability_smoke; do python3 -B scripts/$suite.py; done
npm install --prefix /tmp/dataprep-audit axe-core@4.14.1
AXE_PATH=/tmp/dataprep-audit/node_modules/axe-core/axe.min.js \
  UX_SCREENSHOTS=/tmp/dataprep-states python3 -B scripts/ux_smoke.py
```

## Observed results

The production build and 61 Node tests passed. All four smoke suites ran on Linux headless Chromium 156.0.8078.79. The UX suite used 1280×800, 360×800 and 320×800 CSS pixels with reduced motion. At each size it checked these tasks.

1. Reach the skip link with Tab. Open Help and return with Escape. Open the file chooser with Space. Load the sample with Enter and verify focus on the overview.
2. Preview duplicate removal. Check 10 → 9 rows, initial focus on Cancel, Escape returning focus, cancellation status and disabled Undo. Repeat and approve. Export nine data rows plus a header. Decline replacing the dataset and verify Undo is still available.
3. Focus Validation, Pipelines, Quality reports and Cleaning tools using shortcuts. Inspect columns and the data table. Compare matching IDs with changed text. Drop a CSV containing HTML-like text and verify values remain inert in both comparison and the table.

These are scripted task outcomes. They do not measure human satisfaction or completion time. The UX suite checks document width at each snapshot. Wide tables can scroll inside their own regions. Screenshot filenames use width and state, for example 360-preview.png.

Axe-core 4.14.1 initially flagged 24 contrast nodes on desktop landing and 56 on sample overview, a missing main landmark, invalid drop-zone semantics and inaccessible scrolling on mobile. Follow-up scans also caught a heading skip and low-contrast status badges. The final default axe run reported zero violations across 11 checkpoints per width (welcome, help, overview, preview, validation, pipelines, reports, cleaning, columns, table and comparison results).

Automated checks cannot establish WCAG 2.2 AA compliance. Keyboard tests include targeted key presses and focus assertions, not an exhaustive sequential traversal. Screen reader announcements, touch hardware, high zoom, forced colors, every possible imported value and every transient worker state need manual review. External fonts and analytics were blocked in the UX harness. Firefox, WebKit, branded Chrome and Edge were not tested. Small-screen checks used Chromium viewports on a desktop host.

## Captured states

[Desktop landing](docs/ux/1280-welcome.png) · [Sample overview](docs/ux/1280-overview.png) · [Mobile preview](docs/ux/360-preview.png) · [Mobile comparison](docs/ux/360-results.png)
