// Static content only. Dataset strings stay in the escaped workspace templates.
export function welcome() {
  return `<main id="welcome" tabindex="-1">
    <section class="intro">
      <div class="pitch">
        <div class="local"><svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 2 3 6v6q1 7 9 10 8-3 9-10V6Z M8 12l3 3 5-6"/></svg> Private by design</div>
        <h1>Clean your CSV.<br><em>See every change.</em></h1>
        <p>Find duplicates, fill gaps and check your data against your own rules. Preview each repair before you apply it.</p>
        <strong>Files stay in your browser · No signup</strong>
        <div class="workspace-links"><button id="open-comparison" class="secondary-btn">⇄ Compare two datasets</button><button class="secondary-btn" id="open-sql">SQL workbench</button><button id="open-formats" class="secondary-btn">Excel, JSON &amp; Parquet</button><button id="open-workflow" class="secondary-btn">Workflows</button></div>
      </div>
      <div class="start-card">
        <button id="drop-zone" class="drop-zone" type="button">
          <svg width="96" height="82" viewBox="0 0 96 82" aria-hidden="true">
            <rect x="21" y="13" width="53" height="61" rx="8" fill="#c3cbfc" transform="rotate(-13 48 43)"/>
            <rect x="25" y="6" width="52" height="62" rx="7" fill="white" stroke="#404bc2" stroke-width="2"/>
            <path d="M34 23h34M34 34h34M34 45h34M34 56h34M46 23v33M57 23v33" stroke="#98a4ed" stroke-width="2"/>
            <circle cx="71" cy="57" r="17" fill="#4149bf"/>
            <path d="M71 65V49m-7 7 7-7 7 7" fill="none" stroke="white" stroke-linecap="round" stroke-width="3"/>
          </svg>
          <b>Drop your CSV here</b>
          <span class="primary-btn">Choose a file</span>
          <small>CSV, TSV or TXT · UTF-8 · Up to 15 MiB<br>100,000 rows · 150 columns</small>
        </button>
        <button class="sample-btn" id="sample-btn"><span class="sample-icon" aria-hidden="true">▤</span><span><strong>Try the sample dataset</strong><small>Preview removing one duplicate in 10 rows</small></span><span aria-hidden="true">→</span></button>
      </div>
    </section>
    <section class="how" id="how-it-works">
      <div class="section-head"><h2>From first check to final export</h2></div>
      <div class="steps">
        <div><b>01</b><h3>Inspect the data</h3><p>Review missing values in Data forensics. Use Validation to define what counts as a failure.</p></div>
        <div><b>02</b><h3>Preview a repair</h3><p>Choose a cleaning tool. Check which records would change, then approve or cancel.</p></div>
        <div><b>03</b><h3>Keep your work</h3><p>Download the CSV, save your steps as a pipeline or export a quality report before leaving.</p></div>
      </div>
    </section>
  </main>`
}
