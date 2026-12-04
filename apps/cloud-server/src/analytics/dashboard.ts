import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { CodiwiDatabase, DesktopLaunch } from '@codesync/database';

const sessionCookie = '__Host-codiwi-analytics';
const sessionSeconds = 30 * 24 * 60 * 60;
const timeZone = 'Asia/Kolkata';
const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const versionFormat = /^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$/;

export function dashboardDay(): string {
  return dateFormatter.format(new Date());
}

function cookieToken(req: FastifyRequest): string | undefined {
  return req.headers.cookie?.split(';').map(value => value.trim())
    .find(value => value.startsWith(sessionCookie + '='))?.slice(sessionCookie.length + 1);
}

function setSessionCookie(reply: FastifyReply, token: string, age: number): void {
  reply.header('Set-Cookie', `${sessionCookie}=${token}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${age}`);
}

function privateResponse(reply: FastifyReply): void {
  reply.removeHeader('Access-Control-Allow-Origin');
  reply.header('Cache-Control', 'no-store');
  reply.header('Referrer-Policy', 'no-referrer');
  reply.header('X-Content-Type-Options', 'nosniff');
}

function matchesHash(actual: string, expected: string | null): boolean {
  return Boolean(expected && /^[0-9a-f]{64}$/.test(expected)
    && timingSafeEqual(Buffer.from(actual, 'hex'), Buffer.from(expected, 'hex')));
}

export function registerAnalyticsDashboard(app: FastifyInstance, database: CodiwiDatabase, onlineNow: () => number): void {
  const attempts = new Map<string, { count: number; expires: number }>();
  const ingest = new Map<string, number>();
  let ingestMinute = -1;
  let cached: { key: string; expires: number; data: ReturnType<typeof loadTotals> } | undefined;

  async function sessionHash(req: FastifyRequest): Promise<string | null> {
    const token = cookieToken(req);
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
    const tokenHash = hash(token);
    return await database.getAnalyticsSessionExpiry(tokenHash) ? tokenHash : null;
  }

  async function loadTotals(day: string) {
    const now = Date.now();
    const [summary, dailyActivity, launches] = await Promise.all([
      database.getAnalyticsSummary(false),
      database.getDailyActivity(day, timeZone),
      database.getDesktopLaunchActivity(now),
    ]);
    const { recentUsers: _recentUsers, ...totals } = summary;
    return { ...totals, dailyActivity, launches, timeZone, collectedAt: new Date(now).toISOString() };
  }

  app.post('/api/analytics/desktop-launches', { bodyLimit: 8192 }, async (req, reply) => {
    const now = Date.now();
    const minute = Math.floor(now / 60000);
    if (minute !== ingestMinute) {
      ingestMinute = minute;
      ingest.clear();
    }
    const count = ingest.get(req.ip);
    if ((count ?? 0) >= 120 || (count === undefined && ingest.size >= 4096)) return reply.code(429).send({ success: false });
    ingest.set(req.ip, (count ?? 0) + 1);
    const { installationId, launches } = (req.body || {}) as { installationId?: unknown; launches?: unknown };
    if (typeof installationId !== 'string' || !uuid.test(installationId)
      || !Array.isArray(launches) || launches.length < 1 || launches.length > 16) return reply.code(400).send({ success: false });
    const valid: DesktopLaunch[] = [];
    for (const value of launches) {
      const { id, openedAt, platform, version } = (value || {}) as Partial<DesktopLaunch>;
      const opened = typeof openedAt === 'string' ? Date.parse(openedAt) : NaN;
      if (typeof id !== 'string' || !uuid.test(id) || typeof version !== 'string' || !versionFormat.test(version)
        || (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux')
        || !Number.isFinite(opened) || opened > now + 300000) return reply.code(400).send({ success: false });
      if (opened > now - 7 * 86400000) valid.push({
        id: id.toLowerCase(), installationId: installationId.toLowerCase(),
        openedAt: new Date(Math.min(opened, now)).toISOString(), platform, version,
      });
    }
    if (valid.length) await database.recordDesktopLaunches(valid);
    return reply.code(204).send();
  });

  app.get('/admin/analytics', async (_req, reply) => {
    privateResponse(reply);
    const nonce = randomBytes(16).toString('base64');
    reply.header('Content-Security-Policy', `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'`);
    return reply.type('text/html').send(renderDashboard(nonce));
  });

  app.post('/admin/analytics/session', async (req, reply) => {
    privateResponse(reply);
    if (req.headers['x-codiwi-dashboard'] !== '1') return reply.code(403).send({ error: 'Open the analytics dashboard first.' });
    const key = (req.body as { key?: unknown } | undefined)?.key;
    if (typeof key !== 'string' || key.length < 1 || key.length > 256) {
      return reply.code(400).send({ error: 'Enter your analytics access key.' });
    }
    const now = Date.now();
    for (const [ip, attempt] of attempts) if (attempt.expires <= now) attempts.delete(ip);
    const attempt = attempts.get(req.ip);
    if ((attempt?.count ?? 0) >= 5 || (!attempt && attempts.size >= 1000)) {
      return reply.code(429).send({ error: 'Too many attempts. Try again in a minute.' });
    }
    attempts.set(req.ip, { count: (attempt?.count ?? 0) + 1, expires: attempt?.expires ?? now + 60000 });
    const configuredKey = process.env.ADMIN_API_KEY;
    const verifier = configuredKey ? hash(configuredKey) : await database.getAnalyticsCredential();
    if (!matchesHash(hash(key), verifier)) return reply.code(401).send({ error: 'That analytics access key is invalid.' });
    const oldSession = await sessionHash(req);
    if (oldSession) await database.removeAnalyticsSession(oldSession);
    const token = randomBytes(32).toString('base64url');
    await database.createAnalyticsSession(hash(token), now + sessionSeconds * 1000);
    attempts.delete(req.ip);
    setSessionCookie(reply, token, sessionSeconds);
    return reply.send({ success: true });
  });

  app.delete('/admin/analytics/session', async (req, reply) => {
    privateResponse(reply);
    if (req.headers['x-codiwi-dashboard'] !== '1') return reply.code(403).send({ error: 'Open the analytics dashboard first.' });
    const token = await sessionHash(req);
    if (token) await database.removeAnalyticsSession(token);
    setSessionCookie(reply, '', 0);
    return reply.send({ success: true });
  });

  app.get('/api/analytics/summary', async (req, reply) => {
    privateResponse(reply);
    const header = req.headers['x-admin-key'];
    const configuredKey = process.env.ADMIN_API_KEY;
    const apiAccess = configuredKey && typeof header === 'string' && matchesHash(hash(header), hash(configuredKey));
    if (!apiAccess && !await sessionHash(req)) return reply.code(401).send({ error: 'Sign in to view analytics.' });
    const day = dashboardDay();
    if (cached?.key !== day || cached.expires <= Date.now()) {
      const data = loadTotals(day);
      cached = { key: day, expires: Date.now() + 45000, data };
      void data.catch(() => { if (cached?.data === data) cached = undefined; });
    }
    const totals = await cached.data;
    return reply.send({
      success: true,
      summary: { ...totals, onlineNow: onlineNow(), activeToday: totals.dailyActivity.at(-1)?.activeUsers ?? 0 },
    });
  });
}

function renderDashboard(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Codiwi Analytics</title>
<style nonce="${nonce}">
  * { box-sizing:border-box; }
  [hidden] { display:none !important; }
  body { margin:0; background:#f4f5f7; color:#15222b; font:14px/1.5 system-ui,sans-serif; }
  header { background:#13232b; color:#f7fafb; }
  header > div, main { max-width:1220px; margin:auto; padding:16px clamp(16px,4vw,48px); }
  header > div { display:flex; align-items:center; justify-content:space-between; gap:14px; }
  .brand { font-size:18px; font-weight:720; }
  main { padding-top:28px; }
  h1,h2,p { margin:0; }
  h1 { font-size:clamp(26px,4vw,38px); line-height:1.2; letter-spacing:-.04em; }
  h2 { font-size:18px; letter-spacing:-.02em; }
  .sub, .fine, time { color:#52637a; }
  .sub { margin:8px 0 20px; }
  .panel,.metric { background:#fff; border:1px solid #dee4e7; border-radius:12px; padding:clamp(14px,2vw,22px); }
  .metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:12px; margin-top:16px; }
  .metric span { display:block; color:#52637a; font-size:13px; }
  .metric strong { display:block; font-size:30px; letter-spacing:-.02em; font-variant-numeric:tabular-nums; }
  .columns { display:grid; grid-template-columns:2fr 1fr; gap:14px; margin-top:16px; align-items:start; }
  .launch-windows { display:grid; grid-template-columns:repeat(5,minmax(0,1fr)); gap:1px; background:#dfe9e8; border:1px solid #dfe9e8; border-radius:10px; overflow:hidden; margin:14px 0 24px; }
  .launch-window { background:#f6faf9; padding:13px 15px; min-width:0; }
  .launch-window strong { display:block; font-variant-numeric:tabular-nums; font-size:clamp(25px,3vw,36px); line-height:1.2; color:#103e38; margin:4px 0; }
  .launch-window span { display:block; color:#3c5757; font-size:12px; }
  .section-top { display:flex; align-items:baseline; justify-content:space-between; gap:10px; flex-wrap:wrap; }
  .chart-wrap { position:relative; margin-top:10px; border-left:1px solid #dfe9e8; border-bottom:1px solid #dfe9e8; }
  .chart { width:100%; height:145px; display:block; background:linear-gradient(to top,#eef6f5,white 75%); }
  .chart rect { fill:#178271; }
  .chart rect:hover { fill:#0a5148; }
  .chart-labels { display:flex; justify-content:space-between; gap:8px; color:#52637a; font-size:12px; margin:5px 0 14px; }
  .coverage { color:#435a60; font-size:12px; }
  .panel h2 { margin-bottom:8px; }
  .panel p { margin-bottom:12px; }
  table { border-collapse:collapse; width:100%; text-align:left; }
  th,td { padding:8px 5px; border-bottom:1px solid #edf1f6; }
  th { font-size:12px; font-weight:650; color:#52637a; }
  td { font-variant-numeric:tabular-nums; }
  .activity { display:flex; align-items:center; gap:8px; }
  progress { width:clamp(35px,12vw,145px); height:9px; accent-color:#178271; }
  button,input { font:inherit; border-radius:7px; }
  button { background:#126859; color:#fff; border:0; padding:8px 14px; cursor:pointer; }
  button.secondary { background:#edf6f3; color:#144b40; }
  button:disabled { opacity:.65; cursor:wait; }
  #login { max-width:430px; margin:40px auto; }
  label,input { display:block; }
  label { margin:16px 0 4px; font-weight:600; }
  input { width:100%; border:1px solid #bbc9d9; padding:9px 10px; margin-bottom:12px; }
  #status { color:#a12838; }
  #status:not(:empty) { margin:12px 0; }
  @media (max-width:760px) { .metrics { grid-template-columns:repeat(2,minmax(0,1fr)); } .columns { grid-template-columns:1fr; } .launch-windows { grid-template-columns:repeat(3,minmax(0,1fr)); } }
  @media (max-width:420px) { .launch-windows { grid-template-columns:repeat(2,minmax(0,1fr)); } }
</style>
<header><div><span class="brand">Codiwi Analytics</span><button class="secondary" id="logout" hidden>Sign out</button></div></header>
<main>
  <section class="panel" id="login" hidden>
    <h1>Sign in to analytics</h1>
    <p class="sub">Use the private Codiwi analytics key to view your live dashboard.</p>
    <form id="login-form">
      <label for="key">Analytics access key</label>
      <input id="key" type="password" autocomplete="current-password" required maxlength="256">
      <button id="login-button" type="submit">Open dashboard</button>
    </form>
  </section>
  <p id="status" role="status" aria-live="polite">Loading analytics…</p>
  <section id="dashboard" hidden>
    <h1>Product activity</h1>
    <p class="sub"><time id="updated"></time> · India time</p>
    <section class="panel" aria-labelledby="launch-title">
      <h2 id="launch-title">App opens</h2>
      <div class="launch-windows" id="launch-windows"></div>
      <div class="section-top"><h2>Opens by hour</h2><span class="fine">Last 24 hours</span></div>
      <div class="chart-wrap"><svg id="launch-chart" class="chart" viewBox="0 0 480 145" preserveAspectRatio="none" role="img" aria-label="Hourly app opens in the last 24 hours"></svg></div>
      <div class="chart-labels"><span id="chart-start"></span><span id="chart-middle"></span><span id="chart-end"></span></div>
      <p class="coverage" id="coverage">Includes signed-out opens from versions with launch tracking. One open means Codiwi started a new session.</p>
    </section>
    <div class="metrics">
      <div class="metric"><span>Signed-in accounts</span><strong id="total"></strong><span>Unique tracked accounts</span></div>
      <div class="metric"><span>Online in projects</span><strong id="online"></strong><span>Accounts connected to project sync</span></div>
      <div class="metric"><span>Active accounts today</span><strong id="today"></strong><span>Signed-in activity since midnight</span></div>
      <div class="metric"><span>Download requests</span><strong id="downloads"></strong><span>Recorded through the relay</span></div>
    </div>
    <div class="columns">
      <div class="panel"><h2>Daily activity</h2><table><thead><tr><th>Date</th><th>Active users</th><th>New accounts</th></tr></thead><tbody id="daily"></tbody></table></div>
      <div class="panel">
        <h2>Active accounts</h2>
        <table><tbody id="activity"></tbody></table>
        <h2>Downloads by platform</h2><table><tbody id="platforms"></tbody></table>
      </div>
    </div>
  </section>
</main>
<script nonce="${nonce}">
  const find = id => document.getElementById(id);
  const counts = new Intl.NumberFormat('en-IN');
  const requestHeaders = {'Content-Type': 'application/json', 'X-Codiwi-Dashboard': '1'};
  let refreshRunning = false;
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
  function render(summary) {
    find('login').hidden = true;
    find('dashboard').hidden = false;
    find('logout').hidden = false;
    text('total', counts.format(summary.totalUsers));
    text('online', counts.format(summary.onlineNow));
    text('today', counts.format(summary.activeToday));
    text('downloads', counts.format(summary.totalDownloads));
    text('updated', 'Updated ' + new Date(summary.collectedAt).toLocaleTimeString('en-IN', { timeZone: summary.timeZone }));
    const periodLabels = {30: 'Last 30 min', 60: 'Last hour', 360: 'Last 6 hours', 1440: 'Last 24 hours', 10080: 'Last 7 days'};
    find('launch-windows').replaceChildren(...summary.launches.windows.map(period => {
      const card = document.createElement('div');
      card.className = 'launch-window';
      const label = document.createElement('span');
      label.textContent = periodLabels[period.minutes];
      const value = document.createElement('strong');
      value.textContent = counts.format(period.opens);
      const devices = document.createElement('span');
      devices.textContent = counts.format(period.installations) + (period.installations === 1 ? ' installation' : ' installations');
      card.append(label, value, devices);
      return card;
    }));
    const hours = summary.launches.hourly;
    const hourLabel = time => new Date(time).toLocaleTimeString('en-IN', {hour:'2-digit', minute:'2-digit', timeZone:summary.timeZone});
    const peakHour = Math.max(0, ...hours.map(hour => hour.opens));
    const svg = 'http://www.w3.org/2000/svg';
    find('launch-chart').replaceChildren(...hours.map((hour, index) => {
      const bar = document.createElementNS(svg, 'rect');
      const height = Math.ceil(137 * hour.opens / Math.max(1, peakHour));
      bar.setAttribute('x', String(index * 20 + 3));
      bar.setAttribute('y', String(145 - height));
      bar.setAttribute('width', '14');
      bar.setAttribute('height', String(height));
      bar.setAttribute('rx', '2');
      const title = document.createElementNS(svg, 'title');
      title.textContent = hourLabel(hour.from) + ' · ' + counts.format(hour.opens) + ' opens';
      bar.append(title);
      return bar;
    }));
    text('chart-start', hourLabel(hours[0].from));
    text('chart-middle', hourLabel(hours[12].from));
    text('chart-end', hourLabel(summary.collectedAt));
    find('launch-chart').setAttribute('aria-label', counts.format(hours.reduce((total, hour) => total + hour.opens, 0))
      + ' app opens in the last 24 hours, with a peak of ' + peakHour + ' per hour');
    const peak = Math.max(1, ...summary.dailyActivity.map(day => day.activeUsers));
    find('daily').replaceChildren(...summary.dailyActivity.slice().reverse().map(day => {
      const activity = document.createElement('div');
      activity.className = 'activity';
      const bar = document.createElement('progress');
      bar.max = peak;
      bar.value = day.activeUsers;
      bar.setAttribute('aria-label', 'Active users');
      activity.append(bar, counts.format(day.activeUsers));
      return cells([day.date, activity, counts.format(day.newAccounts)]);
    }));
    find('activity').replaceChildren(
      cells(['Seen in last 24 hours', counts.format(summary.dau)]),
      cells(['Seen in last 7 days', counts.format(summary.wau)]),
      cells(['Seen in last 30 days', counts.format(summary.mau)])
    );
    const platforms = Object.entries(summary.downloadsByPlatform);
    find('platforms').replaceChildren(...(platforms.length
      ? platforms.map(([name, count]) => cells([name === 'macos' ? 'macOS' : name.charAt(0).toUpperCase() + name.slice(1), counts.format(count)]))
      : [cells(['No downloads recorded yet'])]));
  }
  function showLogin() {
    find('login').hidden = false;
    find('dashboard').hidden = true;
    find('logout').hidden = true;
    text('status', '');
  }
  async function refresh() {
    if (refreshRunning) return;
    refreshRunning = true;
    try {
      const response = await fetch('/api/analytics/summary', {cache: 'no-store', signal: AbortSignal.timeout(12000)});
      if (response.status === 401) { showLogin(); return; }
      if (!response.ok) throw new Error();
      render((await response.json()).summary);
      text('status', '');
    } catch {
      text('status', 'Analytics could not refresh. It will try again shortly.');
    } finally { refreshRunning = false; }
  }
  find('login-form').addEventListener('submit', async event => {
    event.preventDefault();
    const button = find('login-button');
    button.disabled = true;
    try {
      const key = find('key').value;
      find('key').value = '';
      const response = await fetch('/admin/analytics/session', {
        method: 'POST', headers: requestHeaders, body: JSON.stringify({ key }), signal: AbortSignal.timeout(12000)
      });
      if (!response.ok) { text('status', (await response.json()).error || 'Sign-in failed.'); return; }
      await refresh();
    } catch {
      text('status', 'Could not sign in. Try again shortly.');
    } finally { button.disabled = false; }
  });
  find('logout').addEventListener('click', async () => {
    try {
      const response = await fetch('/admin/analytics/session', { method: 'DELETE', headers: { 'X-Codiwi-Dashboard': '1' } });
      if (!response.ok) throw new Error();
      showLogin();
    } catch { text('status', 'Could not sign out. Try again.'); }
  });
  setInterval(() => { if (!document.hidden && find('login').hidden) void refresh(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && find('login').hidden) void refresh(); });
  void refresh();
</script>
</html>`;
}
