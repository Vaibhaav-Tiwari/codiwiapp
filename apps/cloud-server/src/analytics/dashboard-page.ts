export function renderDashboard(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Codiwi Analytics</title>
<style nonce="${nonce}">
  * { box-sizing:border-box; }
  [hidden] { display:none !important; }
  :root { color-scheme:light; --ink:#142630; --muted:#536774; --edge:#dbe5e6; --accent:#126b5e; --wash:#edf6f3; }
  body { margin:0; background:#f2f6f6; color:var(--ink); font:14px/1.5 system-ui,sans-serif; }
  header { background:#102a33; color:#f4faf9; }
  header > div, main { width:min(100%,1360px); margin:auto; padding-inline:clamp(16px,4vw,52px); }
  header > div { min-height:64px; display:flex; align-items:center; justify-content:space-between; gap:16px; }
  .brand { font-size:17px; font-weight:700; }
  main { padding-top:30px; padding-bottom:44px; }
  h1,h2,p { margin:0; }
  h1 { font-size:clamp(26px,4vw,38px); letter-spacing:-.045em; line-height:1.13; }
  h2 { font-size:17px; letter-spacing:-.02em; }
  .sub,.fine,.axis,.labels { color:var(--muted); font-size:12px; }
  .sub { margin-top:7px; }
  .fine { margin-top:4px; }
  .panel,.metric { background:#fff; border:1px solid var(--edge); border-radius:12px; }
  .panel { padding:clamp(14px,2vw,22px); }
  .intro,.section-head { display:flex; align-items:center; justify-content:space-between; gap:10px 16px; flex-wrap:wrap; }
  .live { display:flex; align-items:center; gap:9px; flex-wrap:wrap; }
  .pill { border-radius:100px; padding:4px 10px; color:#155748; background:#e2f1eb; font-size:12px; font-weight:650; }
  .pill.stale { color:#824510; background:#fbefd9; }
  .metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin:18px 0 14px; }
  .metric { padding:14px 16px; min-width:0; }
  .metric:first-child { background:#eaf5f2; border-color:#c9e0da; }
  .metric span { display:block; color:var(--muted); font-size:12px; }
  .metric strong { display:block; margin:2px 0; font-size:clamp(23px,3vw,34px); letter-spacing:-.04em; font-variant-numeric:tabular-nums; }
  .split { display:grid; grid-template-columns:repeat(3,minmax(0,1fr)); gap:12px; margin-top:14px; }
  .lower { display:grid; grid-template-columns:1.35fr 1fr; gap:12px; margin-top:14px; align-items:start; }
  .history { margin-top:14px; }
  .history .metrics { grid-template-columns:repeat(3,minmax(0,1fr)); }
  .history-chart { max-height:144px; margin-top:12px; }
  .history-labels { margin-left:0; }
  .history-download { display:inline-block; font-weight:650; }
  .history-note { margin-top:10px; }
  .periods,.toggle { display:flex; flex-wrap:wrap; gap:3px; padding:3px; border:1px solid #e1e9e9; border-radius:8px; background:#f4f7f7; }
  .toggle { width:fit-content; }
  button,input { font:inherit; }
  button { cursor:pointer; border:1px solid transparent; border-radius:6px; background:var(--accent); color:#fff; padding:7px 12px; }
  button.secondary { background:var(--wash); color:#164e42; }
  button:disabled { cursor:wait; opacity:.7; }
  .periods button,.toggle button { color:#405960; background:transparent; padding:5px 9px; font-size:12px; }
  .periods button[aria-pressed="true"],.toggle button[aria-pressed="true"] { color:#0f554a; background:#fff; border-color:#d6e4e2; font-weight:700; }
  button:focus-visible, summary:focus-visible, input:focus-visible { outline:2px solid #1c8474; outline-offset:2px; }
  .chart-panel .section-head { margin-bottom:14px; }
  .chart-area { display:grid; grid-template-columns:34px minmax(0,1fr); gap:7px; margin-top:12px; }
  .axis { display:flex; flex-direction:column; justify-content:space-between; text-align:right; height:214px; line-height:1; }
  .chart { display:block; width:100%; height:214px; overflow:visible; background:linear-gradient(180deg,#fff 65%,#f1f8f6); }
  .grid { stroke:#dbe7e4; stroke-width:1; vector-effect:non-scaling-stroke; }
  .bar { fill:#218977; }
  .bucket:hover .bar,.bucket.active .bar { fill:#123f3b; }
  .hit { fill:transparent; }
  .labels { display:flex; justify-content:space-between; gap:6px; margin:7px 0 0 41px; }
  .details { margin-top:12px; padding:9px 11px; border-radius:7px; background:#f0f7f5; color:#26534e; font-size:12px; min-height:36px; }
  .table-wrap { overflow-x:auto; }
  details { margin-top:12px; }
  summary { cursor:pointer; color:var(--accent); font-size:13px; font-weight:650; }
  details .table-wrap { margin-top:8px; max-height:270px; overflow:auto; }
  table { border-collapse:collapse; width:100%; text-align:left; }
  th,td { padding:8px 5px; border-bottom:1px solid #edf2f2; vertical-align:top; }
  th { font-weight:650; color:var(--muted); font-size:11px; }
  td { font-variant-numeric:tabular-nums; overflow-wrap:anywhere; }
  .split th:not(:first-child),.split td:not(:first-child) { text-align:right; white-space:nowrap; }
  .ranking { margin-top:9px; }
  .country-list { max-height:315px; overflow:auto; }
  progress { display:block; width:100%; height:4px; margin-top:4px; accent-color:#258c79; }
  a { color:var(--accent); }
  .foot { margin-top:8px; color:var(--muted); font-size:11px; }
  #login { max-width:440px; margin:40px auto; }
  #login label,#login input { display:block; }
  #login label { margin:18px 0 4px; font-weight:650; }
  #login input { width:100%; border:1px solid #b8cbcc; padding:9px 10px; margin-bottom:12px; border-radius:6px; }
  #status { color:#9e2639; }
  #status:not(:empty) { margin-bottom:14px; }
  @media (max-width:850px) { .split { grid-template-columns:1fr 1fr; } .lower { grid-template-columns:1fr; } }
  @media (max-width:590px) {
    .metrics { grid-template-columns:1fr 1fr; } .split { grid-template-columns:1fr; }
    .history .metrics { grid-template-columns:1fr; }
    .chart,.axis { height:165px; } main { padding-top:20px; }
    .periods button { padding-inline:7px; } .labels span:nth-child(2) { display:none; }
  }
</style>
<header><div><span class="brand">Codiwi Analytics</span><button class="secondary" id="logout" hidden>Sign out</button></div></header>
<main>
  <section class="panel" id="login" hidden>
    <h1>Sign in to analytics</h1>
    <p class="sub">Enter your private Codiwi analytics key.</p>
    <form id="login-form">
      <label for="key">Analytics access key</label>
      <input id="key" type="password" autocomplete="current-password" required maxlength="256">
      <button id="login-button" type="submit">Open dashboard</button>
    </form>
  </section>
  <p id="status" role="status" aria-live="polite">Loading analytics…</p>
  <div id="dashboard" hidden>
    <div class="intro">
      <div><h1>Desktop activity</h1><p class="sub">Launches from Codiwi 0.1.13 and later · India time</p></div>
      <div class="live"><span class="pill" id="live">Live · 15s</span><time id="updated" class="fine"></time><button id="refresh" class="secondary">Refresh</button></div>
    </div>
    <div class="metrics">
      <div class="metric"><span>App opens</span><strong id="opens"></strong><span id="opens-range"></span></div>
      <div class="metric"><span>Unique installations</span><strong id="installations"></strong><span id="devices-range"></span></div>
      <div class="metric"><span>App opens today</span><strong id="today-opens"></strong><span>Since midnight in India</span></div>
      <div class="metric"><span>Online in projects</span><strong id="online"></strong><span>Accounts connected to project sync</span></div>
    </div>
    <section class="panel chart-panel" aria-labelledby="launch-title">
      <div class="section-head">
        <div><h2 id="launch-title">Launch activity</h2><p id="resolution" class="fine"></p></div>
        <div class="periods" aria-label="Time range" role="group">
          <button data-range="30" aria-pressed="true">30 min</button><button data-range="60" aria-pressed="false">1 hour</button>
          <button data-range="360" aria-pressed="false">6 hours</button><button data-range="1440" aria-pressed="false">24 hours</button>
          <button data-range="10080" aria-pressed="false">7 days</button><button data-range="43200" aria-pressed="false">30 days</button>
        </div>
      </div>
      <div class="toggle" role="group" aria-label="Chart metric">
        <button data-metric="opens" aria-pressed="true">App opens</button><button data-metric="installations" aria-pressed="false">Installations</button>
      </div>
      <div class="chart-area" aria-hidden="true">
        <div class="axis"><span id="axis-high"></span><span id="axis-mid"></span><span>0</span></div>
        <svg id="launch-chart" class="chart" viewBox="0 0 1000 214" preserveAspectRatio="none"></svg>
      </div>
      <div class="labels"><span id="chart-start"></span><span id="chart-middle"></span><span id="chart-end"></span></div>
      <p class="details" id="bucket-info"></p>
      <details><summary>View exact time buckets</summary><div class="table-wrap">
        <table><thead><tr><th scope="col">Period start</th><th scope="col">Opens</th><th scope="col">Installations</th></tr></thead><tbody id="bucket-table"></tbody></table>
      </div></details>
      <p class="foot">One open is one desktop session start, including signed-out usage. A device can appear in more than one time bucket.</p>
    </section>
    <div class="split">
      <section class="panel">
        <h2>Countries</h2><p class="fine">Approximate location when the launch was reported</p>
        <div class="country-list"><table class="ranking"><thead><tr><th scope="col">Country</th><th scope="col">Opens</th><th scope="col">Installs</th><th scope="col">Share</th></tr></thead><tbody id="countries"></tbody></table></div>
        <p class="foot"><a href="https://db-ip.com/" target="_blank" rel="noopener noreferrer">IP Geolocation by DB-IP</a></p>
      </section>
      <section class="panel">
        <h2>Operating systems</h2><p class="fine">Platforms that reported a launch</p>
        <table class="ranking"><thead><tr><th scope="col">System</th><th scope="col">Opens</th><th scope="col">Installs</th></tr></thead><tbody id="platforms"></tbody></table>
      </section>
      <section class="panel">
        <h2>App versions</h2><p class="fine">Most opened versions in this range</p>
        <table class="ranking"><thead><tr><th scope="col">Version</th><th scope="col">Opens</th><th scope="col">Installs</th></tr></thead><tbody id="versions"></tbody></table>
      </section>
    </div>
    <div class="lower">
      <section class="panel"><h2>Signed-in account activity</h2>
        <p class="fine">Accounts seen through sign-in activity or project sync</p>
        <details><summary>Daily account totals</summary><div class="table-wrap"><table>
          <thead><tr><th scope="col">Date</th><th scope="col">Active accounts</th><th scope="col">New accounts</th></tr></thead><tbody id="daily"></tbody></table></div></details>
      </section>
      <section class="panel"><h2>Account and download totals</h2><table class="ranking"><tbody id="account-totals"></tbody></table></section>
    </div>
    <section class="panel history" aria-labelledby="history-title">
      <div class="section-head">
        <div><h2 id="history-title">Analytics history</h2><p class="fine" id="history-dates">Daily totals are retained in India time</p></div>
        <div class="periods" role="group" aria-label="History date range">
          <button data-history-period="12m" aria-pressed="true">12 months</button>
          <button data-history-period="24m" aria-pressed="false">24 months</button>
          <button data-history-period="all" aria-pressed="false">All time</button>
        </div>
      </div>
      <p class="fine history-note" id="history-status" aria-live="polite"></p>
      <div id="history-data" hidden>
        <div class="metrics">
          <div class="metric"><span>Recorded desktop opens</span><strong id="history-opens"></strong><span>From Codiwi 0.1.13 onward</span></div>
          <div class="metric"><span>Signed-in reports</span><strong id="history-signed-in"></strong><span>Includes records from earlier releases</span></div>
          <div class="metric"><span>New accounts</span><strong id="history-accounts"></strong><span>Accounts first recorded in this range</span></div>
        </div>
        <div class="toggle" role="group" aria-label="Historical chart metric">
          <button data-history-metric="opens" aria-pressed="true">Desktop opens</button>
          <button data-history-metric="signedInReports" aria-pressed="false">Signed-in reports</button>
        </div>
        <svg id="history-chart" class="chart history-chart" viewBox="0 0 1000 144" preserveAspectRatio="none" role="img" aria-label="Historical analytics chart"></svg>
        <div class="labels history-labels"><span id="history-start"></span><span id="history-end"></span></div>
        <details><summary>View exact historical totals</summary><div class="table-wrap"><table>
          <thead><tr><th scope="col">Period</th><th scope="col">Opens</th><th scope="col">Installation-days</th><th scope="col">Signed-in reports</th><th scope="col">New accounts</th></tr></thead><tbody id="history-table"></tbody>
        </table></div></details>
        <p class="foot history-note">Signed-in reports can include starts and sign-ins. Installation-days count each device once per day. Minute-level launch data is kept for about 30 days.</p>
        <a class="history-download" id="history-export" href="/api/analytics/history.csv?period=12m" download>Download daily CSV</a>
      </div>
    </section>
  </div>
</main>
<script nonce="${nonce}">
  const find = id => document.getElementById(id);
  const counts = new Intl.NumberFormat('en-IN');
  const percent = new Intl.NumberFormat('en-IN', { style:'percent', maximumFractionDigits:1 });
  const countryNames = new Intl.DisplayNames(['en-IN'], { type:'region' });
  const timeZone = 'Asia/Kolkata';
  const timeLabel = new Intl.DateTimeFormat('en-IN', { timeZone, hour:'2-digit', minute:'2-digit' });
  const dateLabel = new Intl.DateTimeFormat('en-IN', { timeZone, day:'numeric', month:'short' });
  const fullLabel = new Intl.DateTimeFormat('en-IN', { timeZone, day:'numeric', month:'short', hour:'2-digit', minute:'2-digit' });
  const rangeNames = {30:'Last 30 minutes',60:'Last hour',360:'Last 6 hours',1440:'Last 24 hours',10080:'Last 7 days',43200:'Last 30 days'};
  const monthLabel = new Intl.DateTimeFormat('en-IN', {year:'numeric',month:'short',timeZone:'UTC'});
  const platformNames = {win32:'Windows',darwin:'macOS',linux:'Linux'};
  const requestHeaders = {'Content-Type':'application/json','X-Codiwi-Dashboard':'1'};
  let range = 30, metric = 'opens', request, snapshot;
  let historyPeriod = '12m', historyMetric = 'opens', historyRequest, historySnapshot, historyStarted = false;
  function text(id, value) { find(id).textContent = value; }
  function cells(values) {
    const row = document.createElement('tr');
    for (const value of values) {
      const cell = document.createElement('td');
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value;
      row.append(cell);
    }
    return row;
  }
  function svg(name, attributes) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', name);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
    return node;
  }
  function showChart(report) {
    const buckets = report.buckets;
    const daily = report.bucketMinutes === 1440;
    const label = value => (daily ? dateLabel : timeLabel).format(new Date(value));
    const step = 1000 / buckets.length;
    const peak = Math.max(2, Math.ceil(Math.max(...buckets.map(bucket => bucket[metric])) / 2) * 2);
    const chart = find('launch-chart');
    const grid = [1,107,213].map(y => svg('line', {x1:0,y1:y,x2:1000,y2:y,class:'grid'}));
    const groups = buckets.map((bucket, index) => {
      const group = svg('g', {class:'bucket'});
      const height = 211 * bucket[metric] / peak;
      group.append(svg('rect', {x:(index+.18)*step,y:213-height,width:step*.64,height,rx:2,class:'bar'}));
      group.append(svg('rect', {x:index*step,y:0,width:step,height:214,class:'hit'}));
      const highlight = () => {
        chart.querySelector('.active')?.classList.remove('active');
        group.classList.add('active');
        text('bucket-info', (daily ? dateLabel : fullLabel).format(new Date(bucket.from)) + ' · '
          + counts.format(bucket.opens) + (bucket.opens === 1 ? ' open · ' : ' opens · ')
          + counts.format(bucket.installations) + (bucket.installations === 1 ? ' installation' : ' installations'));
      };
      group.addEventListener('pointerenter', highlight);
      group.addEventListener('click', highlight);
      return group;
    });
    chart.replaceChildren(...grid,...groups);
    chart.onpointerleave = () => {
      chart.querySelector('.active')?.classList.remove('active');
      text('bucket-info', report.opens ? 'Point to a bar for its exact time and counts.' : 'No launches were recorded in this period.');
    };
    chart.onpointerleave();
    text('axis-high', counts.format(peak));
    text('axis-mid', counts.format(peak / 2));
    text('chart-start', label(report.start));
    text('chart-middle', label(buckets[Math.floor(buckets.length / 2)].from));
    text('chart-end', label(report.end));
    const resolution = {1:'One minute per bar',10:'Ten minutes per bar',60:'One hour per bar',1440:'One calendar day per bar'};
    text('resolution', resolution[report.bucketMinutes] + ' · ' + rangeNames[report.range]);
    find('bucket-table').replaceChildren(...buckets.slice().reverse().map(row => cells([
      (daily ? dateLabel : fullLabel).format(new Date(row.from)), counts.format(row.opens), counts.format(row.installations),
    ])));
  }
  function showBreakdown(report, id, name, showShare) {
    const rows = report.breakdowns[id];
    const peak = Math.max(1, ...rows.map(row => row.opens));
    const target = {country:'countries',platform:'platforms',version:'versions'}[id];
    find(target).replaceChildren(...(rows.length ? rows.map(row => {
      const label = document.createElement('div');
      const bar = document.createElement('progress');
      bar.max = peak;
      bar.value = row.opens;
      bar.setAttribute('aria-hidden','true');
      label.append(document.createTextNode(name(row.key)), bar);
      const data = [label, counts.format(row.opens), counts.format(row.installations)];
      if (showShare) data.push(percent.format(row.opens / report.opens));
      return cells(data);
    }) : [cells(showShare ? ['No launches yet','—','—','—'] : ['No launches yet','—','—'])]));
  }
  function periodLabel(period) {
    return period.length === 4 ? period : monthLabel.format(new Date(period + '-01T00:00:00Z'));
  }
  function showHistoryChart(history) {
    const rows = history.buckets;
    const width = 1000 / rows.length;
    const peak = Math.max(1, ...rows.map(row => row[historyMetric]));
    const metricLabel = historyMetric === 'opens' ? 'desktop opens' : 'signed-in reports';
    const chart = find('history-chart');
    chart.setAttribute('aria-label', 'Historical ' + metricLabel + ' by ' + (history.yearly ? 'year' : 'month'));
    const lines = [1,72,143].map(y => svg('line',{x1:0,y1:y,x2:1000,y2:y,class:'grid'}));
    chart.replaceChildren(...lines,...rows.map((row, i) => {
      const height = row[historyMetric] / peak * 141;
      const bar = svg('rect',{x:(i+.18)*width,y:143-height,width:width*.64,height,rx:2,class:'bar'});
      const title = svg('title',{});
      title.textContent = periodLabel(row.period) + ' · ' + counts.format(row[historyMetric]) + ' ' + metricLabel;
      bar.append(title);
      return bar;
    }));
    text('history-start', periodLabel(rows[0].period));
    text('history-end', periodLabel(rows.at(-1).period));
  }
  async function refreshHistory() {
    historyRequest?.abort();
    const active = new AbortController();
    historyRequest = active;
    historyStarted = true;
    text('history-status','Loading history…');
    try {
      const response = await fetch('/api/analytics/history?period=' + historyPeriod, {
        cache:'no-store', signal:AbortSignal.any([active.signal,AbortSignal.timeout(12000)])
      });
      if (active.signal.aborted) return;
      if (response.status === 401) { showLogin(); return; }
      if (!response.ok) throw new Error();
      const { history } = await response.json();
      if (active.signal.aborted) return;
      historySnapshot = history;
      find('history-data').hidden = false;
      text('history-status','');
      text('history-dates',history.from + ' to ' + history.through + ' · India time');
      text('history-opens',counts.format(history.totals.opens));
      text('history-signed-in',counts.format(history.totals.signedInReports));
      text('history-accounts',counts.format(history.totals.newAccounts));
      showHistoryChart(history);
      find('history-table').replaceChildren(...history.buckets.slice().reverse().map(row => cells([
        periodLabel(row.period), counts.format(row.opens), counts.format(row.installationDays),
        counts.format(row.signedInReports), counts.format(row.newAccounts),
      ])));
      find('history-export').href = '/api/analytics/history.csv?period=' + historyPeriod;
    } catch {
      if (!active.signal.aborted) text('history-status','History could not load. Select a date range to retry.');
    } finally { if (historyRequest === active) historyRequest = undefined; }
  }
  function render(summary) {
    snapshot = summary.launchReport;
    find('login').hidden = true;
    find('dashboard').hidden = false;
    find('logout').hidden = false;
    find('live').classList.remove('stale');
    text('live', 'Live · 15s');
    text('updated', 'Updated ' + fullLabel.format(new Date(snapshot.end)));
    text('opens', counts.format(snapshot.opens));
    text('installations', counts.format(snapshot.installations));
    text('opens-range', rangeNames[snapshot.range]);
    text('devices-range', rangeNames[snapshot.range]);
    text('today-opens', counts.format(snapshot.today.opens));
    text('online', counts.format(summary.onlineNow));
    showChart(snapshot);
    showBreakdown(snapshot,'country', code => code ? countryNames.of(code) || code : 'Unknown', true);
    showBreakdown(snapshot,'platform', code => platformNames[code] || code, false);
    showBreakdown(snapshot,'version', code => code, false);
    find('daily').replaceChildren(...summary.dailyActivity.slice().reverse().map(day =>
      cells([day.date, counts.format(day.activeUsers), counts.format(day.newAccounts)])));
    find('account-totals').replaceChildren(
      cells(['Signed-in accounts recorded', counts.format(summary.totalUsers)]),
      cells(['Active accounts today', counts.format(summary.activeToday)]),
      cells(['Active accounts in the last 7 days', counts.format(summary.wau)]),
      cells(['Relay download requests', counts.format(summary.totalDownloads)])
    );
    if (!historyStarted) void refreshHistory();
  }
  function showLogin() {
    request?.abort();
    historyRequest?.abort();
    historyStarted = false;
    historySnapshot = undefined;
    find('history-data').hidden = true;
    snapshot = undefined;
    find('login').hidden = false;
    find('dashboard').hidden = true;
    find('logout').hidden = true;
    text('status','');
  }
  async function refresh(replace = false) {
    if (request && !replace) return;
    request?.abort();
    const active = new AbortController();
    request = active;
    try {
      const response = await fetch('/api/analytics/summary?range=' + range, {
        cache:'no-store', signal:AbortSignal.any([active.signal, AbortSignal.timeout(12000)])
      });
      if (active.signal.aborted) return;
      if (response.status === 401) { showLogin(); return; }
      if (!response.ok) throw new Error();
      const { summary } = await response.json();
      if (active.signal.aborted) return;
      render(summary);
      text('status','');
    } catch {
      if (active.signal.aborted) return;
      find('live').classList.add('stale');
      text('live','Refresh delayed');
      text('status','Could not refresh analytics. Try again shortly.');
    } finally { if (request === active) request = undefined; }
  }
  document.querySelectorAll('[data-range]').forEach(button => button.addEventListener('click', () => {
    range = Number(button.dataset.range);
    document.querySelectorAll('[data-range]').forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
    void refresh(true);
  }));
  document.querySelectorAll('[data-metric]').forEach(button => button.addEventListener('click', () => {
    metric = button.dataset.metric;
    document.querySelectorAll('[data-metric]').forEach(choice => choice.setAttribute('aria-pressed', String(choice === button)));
    if (snapshot) showChart(snapshot);
  }));
  document.querySelectorAll('[data-history-period]').forEach(button => button.addEventListener('click', () => {
    historyPeriod = button.dataset.historyPeriod;
    document.querySelectorAll('[data-history-period]').forEach(choice => choice.setAttribute('aria-pressed',String(choice === button)));
    find('history-data').hidden = true;
    void refreshHistory();
  }));
  document.querySelectorAll('[data-history-metric]').forEach(button => button.addEventListener('click', () => {
    historyMetric = button.dataset.historyMetric;
    document.querySelectorAll('[data-history-metric]').forEach(choice => choice.setAttribute('aria-pressed',String(choice === button)));
    if (historySnapshot) showHistoryChart(historySnapshot);
  }));
  find('refresh').addEventListener('click', () => void refresh(true));
  find('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = find('login-button');
    button.disabled = true;
    try {
      const key = find('key').value;
      find('key').value = '';
      const response = await fetch('/admin/analytics/session', {
        method:'POST', headers:requestHeaders, body:JSON.stringify({key}), signal:AbortSignal.timeout(12000)
      });
      if (!response.ok) { text('status',(await response.json()).error || 'Sign-in failed.'); return; }
      await refresh(true);
    } catch { text('status','Could not sign in. Try again shortly.'); }
    finally { button.disabled = false; }
  });
  find('logout').addEventListener('click', async () => {
    try {
      const response = await fetch('/admin/analytics/session', {method:'DELETE', headers:{'X-Codiwi-Dashboard':'1'}});
      if (!response.ok) throw new Error();
      showLogin();
    } catch { text('status','Could not sign out. Try again.'); }
  });
  setInterval(() => { if (!document.hidden && find('login').hidden) void refresh(); },15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && find('login').hidden) void refresh(); });
  void refresh();
</script>
</html>`;
}
