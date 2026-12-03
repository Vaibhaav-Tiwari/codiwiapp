import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { CodiwiDatabase } from '@codesync/database';

const sessionCookie = '__Host-codiwi-analytics';
const sessionSeconds = 30 * 24 * 60 * 60;
const timeZone = 'Asia/Kolkata';
const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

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
  let cached: { key: string; expires: number; data: ReturnType<typeof loadTotals> } | undefined;

  async function sessionHash(req: FastifyRequest): Promise<string | null> {
    const token = cookieToken(req);
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
    const tokenHash = hash(token);
    return await database.getAnalyticsSessionExpiry(tokenHash) ? tokenHash : null;
  }

  async function loadTotals(day: string) {
    const [summary, dailyActivity] = await Promise.all([
      database.getAnalyticsSummary(false),
      database.getDailyActivity(day, timeZone),
    ]);
    const { recentUsers: _recentUsers, ...totals } = summary;
    return { ...totals, dailyActivity, timeZone, collectedAt: new Date().toISOString() };
  }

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
  body { margin:0; background:#f3f6fa; color:#16243a; font:15px/1.55 system-ui,sans-serif; }
  header { background:#fff; border-bottom:1px solid #dfe6ef; }
  header > div, main { max-width:1080px; margin:auto; padding:18px 24px; }
  header > div { display:flex; align-items:center; justify-content:space-between; gap:14px; }
  .brand { font-size:18px; font-weight:720; }
  main { padding-top:34px; }
  h1,h2,p { margin:0; }
  h1 { font-size:30px; line-height:1.2; letter-spacing:-.03em; }
  h2 { font-size:17px; }
  .sub, .fine, time { color:#52637a; }
  .sub { margin:8px 0 20px; }
  .panel,.metric { background:#fff; border:1px solid #dfe6ef; border-radius:12px; padding:18px; }
  .metrics { display:grid; grid-template-columns:repeat(4,minmax(0,1fr)); gap:14px; margin-bottom:16px; }
  .metric span { display:block; color:#52637a; font-size:13px; }
  .metric strong { display:block; font-size:30px; letter-spacing:-.02em; font-variant-numeric:tabular-nums; }
  .columns { display:grid; grid-template-columns:2fr 1fr; gap:14px; margin-top:16px; align-items:start; }
  .panel h2 { margin-bottom:8px; }
  .panel p { margin-bottom:12px; }
  table { border-collapse:collapse; width:100%; text-align:left; }
  th,td { padding:8px 5px; border-bottom:1px solid #edf1f6; }
  th { font-size:12px; font-weight:650; color:#52637a; }
  td { font-variant-numeric:tabular-nums; }
  .activity { display:flex; align-items:center; gap:8px; }
  progress { width:clamp(35px,12vw,145px); height:10px; accent-color:#2454a5; }
  button,input { font:inherit; border-radius:7px; }
  button { background:#173c79; color:#fff; border:0; padding:8px 14px; cursor:pointer; }
  button.secondary { background:#eaf0fa; color:#173c79; }
  button:disabled { opacity:.65; cursor:wait; }
  #login { max-width:430px; margin:40px auto; }
  label,input { display:block; }
  label { margin:16px 0 4px; font-weight:600; }
  input { width:100%; border:1px solid #bbc9d9; padding:9px 10px; margin-bottom:12px; }
  #status { margin:12px 0; min-height:1.5em; color:#a12838; }
  @media (max-width:760px) { .metrics { grid-template-columns:repeat(2,minmax(0,1fr)); } .columns { grid-template-columns:1fr; } }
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
    <p class="sub"><time id="updated"></time> · Daily totals use India time</p>
    <div class="metrics">
      <div class="metric"><span>Signed-in accounts</span><strong id="total"></strong><span>Unique tracked accounts</span></div>
      <div class="metric"><span>Online now</span><strong id="online"></strong><span>Connected to project sync</span></div>
      <div class="metric"><span>Active today</span><strong id="today"></strong><span>App opens and project connections</span></div>
      <div class="metric"><span>Downloads</span><strong id="downloads"></strong><span>Recorded installer requests</span></div>
    </div>
    <div class="columns">
      <div class="panel"><h2>Daily activity</h2><table><thead><tr><th>Date</th><th>Active users</th><th>New accounts</th></tr></thead><tbody id="daily"></tbody></table></div>
      <div class="panel">
        <h2>Recent app activity</h2>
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
    text('updated', 'Checked ' + new Date().toLocaleTimeString('en-IN', { timeZone: summary.timeZone }));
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
