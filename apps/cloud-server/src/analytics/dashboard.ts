import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { desktopAnalyticsTimeZone, desktopLaunchRanges, type CodiwiDatabase, type DesktopLaunch, type DesktopLaunchRange } from '@codesync/database';
import { createCountryLookup } from './country.js';
import { renderDashboard } from './dashboard-page.js';

const sessionCookie = '__Host-codiwi-analytics';
const sessionSeconds = 30 * 24 * 60 * 60;
const timeZone = desktopAnalyticsTimeZone;
const dayOffsetMinutes = 330;
const dateFormatter = new Intl.DateTimeFormat('sv-SE', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const versionFormat = /^[0-9]{1,6}\.[0-9]{1,6}\.[0-9]{1,6}$/;
const historyPeriods = ['12m', '24m', 'all'] as const;
type HistoryPeriod = typeof historyPeriods[number];
type HistoryDay = Awaited<ReturnType<CodiwiDatabase['getAnalyticsHistory']>>[number];

function historyBounds(period: HistoryPeriod) {
  const through = dashboardDay();
  const month = new Date(through.slice(0, 7) + '-01T00:00:00Z');
  month.setUTCMonth(month.getUTCMonth() - (period === '12m' ? 11 : 23));
  return { from: period === 'all' ? null : month.toISOString().slice(0, 10), through };
}

function monthlyHistory(daily: HistoryDay[], from: string | null, through: string) {
  const totals = { opens: 0, installationDays: 0, signedInReports: 0, newAccounts: 0 };
  const first = from ?? daily[0]?.date ?? through;
  const monthIndex = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const yearly = monthIndex(through) - monthIndex(first) >= 36;
  const cursor = new Date(first.slice(0, yearly ? 4 : 7) + (yearly ? '-01-01' : '-01') + 'T00:00:00Z');
  const buckets = new Map<string, typeof totals & { period: string }>();
  while (cursor.toISOString().slice(0, 10) <= through) {
    const period = cursor.toISOString().slice(0, yearly ? 4 : 7);
    buckets.set(period, { period, ...totals });
    cursor.setUTCMonth(cursor.getUTCMonth() + (yearly ? 12 : 1));
  }
  for (const day of daily) {
    const row = buckets.get(day.date.slice(0, yearly ? 4 : 7));
    if (!row) continue;
    row.opens += day.opens;
    row.installationDays += day.installations;
    row.signedInReports += day.signedInReports;
    row.newAccounts += day.newAccounts;
    totals.opens += day.opens;
    totals.installationDays += day.installations;
    totals.signedInReports += day.signedInReports;
    totals.newAccounts += day.newAccounts;
  }
  return { from: first, through, yearly, totals, buckets: [...buckets.values()] };
}

function csvCell(value: string | number) {
  if (typeof value === 'number') return String(value);
  const safe = /^[=+\-@\t\r]/.test(value) ? "'" + value : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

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
  const reports = new Map<DesktopLaunchRange, { expires: number; data: ReturnType<CodiwiDatabase['getDesktopLaunchReport']> }>();
  const countryFor = createCountryLookup(app.log);

  async function sessionHash(req: FastifyRequest): Promise<string | null> {
    const token = cookieToken(req);
    if (!token || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return null;
    const tokenHash = hash(token);
    return await database.getAnalyticsSessionExpiry(tokenHash) ? tokenHash : null;
  }

  async function canRead(req: FastifyRequest) {
    const header = req.headers['x-admin-key'];
    const key = process.env.ADMIN_API_KEY;
    return Boolean(key && typeof header === 'string' && matchesHash(hash(header), hash(key))) || Boolean(await sessionHash(req));
  }

  async function historyRequest(req: FastifyRequest, reply: FastifyReply, csv = false) {
    privateResponse(reply);
    if (!await canRead(req)) return reply.code(401).send({ error: 'Sign in to view analytics.' });
    const requested = (req.query as { period?: unknown }).period ?? 'all';
    const period = historyPeriods.find(value => value === requested);
    if (!period) return reply.code(400).send({ error: 'Unknown history time range.' });
    const { from, through } = historyBounds(period);
    const [daily, breakdown] = await Promise.all([
      database.getAnalyticsHistory(from, through),
      csv ? database.getLaunchBreakdownHistory(from, through) : Promise.resolve([]),
    ]);
    if (!csv) return reply.send({ success: true, history: monthlyHistory(daily, from, through) });
    const rows: (string | number)[][] = [['date_ist', 'dimension', 'segment', 'app_opens', 'unique_installations_that_day', 'signed_in_reports', 'new_accounts']];
    for (const day of daily) rows.push([day.date, 'all', '', day.opens, day.installations, day.signedInReports, day.newAccounts]);
    for (const counts of breakdown) {
      if (counts.dimension !== 'all') rows.push([counts.date, counts.dimension, counts.segment || 'Unknown', counts.opens, counts.installations, '', '']);
    }
    return reply.header('Content-Disposition', `attachment; filename="codiwi-analytics-${period}-${through}.csv"`)
      .type('text/csv; charset=utf-8').send(rows.map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n');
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
    const country = countryFor(req);
    const valid: DesktopLaunch[] = [];
    for (const value of launches) {
      const { id, openedAt, platform, version } = (value || {}) as Partial<DesktopLaunch>;
      const opened = typeof openedAt === 'string' ? Date.parse(openedAt) : NaN;
      if (typeof id !== 'string' || !uuid.test(id) || typeof version !== 'string' || !versionFormat.test(version)
        || (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux')
        || !Number.isFinite(opened) || opened > now + 300000) return reply.code(400).send({ success: false });
      if (opened > now - 7 * 86400000) valid.push({
        id: id.toLowerCase(), installationId: installationId.toLowerCase(),
        openedAt: new Date(Math.min(opened, now)).toISOString(), platform, version, country,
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

  app.get('/api/analytics/history', (req, reply) => historyRequest(req, reply));
  app.get('/api/analytics/history.csv', (req, reply) => historyRequest(req, reply, true));

  app.get('/api/analytics/summary', async (req, reply) => {
    privateResponse(reply);
    if (!await canRead(req)) return reply.code(401).send({ error: 'Sign in to view analytics.' });
    const rawRange = (req.query as { range?: unknown }).range;
    const range = desktopLaunchRanges.find(minutes => String(minutes) === rawRange);
    if (rawRange !== undefined && range === undefined) return reply.code(400).send({ error: 'Unknown analytics time range.' });
    const day = dashboardDay();
    const now = Date.now();
    if (cached?.key !== day || cached.expires <= now) {
      const data = loadTotals(day);
      cached = { key: day, expires: now + 45000, data };
      void data.catch(() => { if (cached?.data === data) cached = undefined; });
    }
    let report: ReturnType<CodiwiDatabase['getDesktopLaunchReport']> | undefined;
    if (range !== undefined) {
      const entry = reports.get(range);
      if (entry && entry.expires > now) report = entry.data;
      else {
        const data = database.getDesktopLaunchReport(range, now, dayOffsetMinutes);
        reports.set(range, { expires: now + 12000, data });
        void data.catch(() => { if (reports.get(range)?.data === data) reports.delete(range); });
        report = data;
      }
    }
    const [totals, launchReport] = await Promise.all([cached.data, report]);
    return reply.send({
      success: true,
      summary: { ...totals, launchReport, onlineNow: onlineNow(), activeToday: totals.dailyActivity.at(-1)?.activeUsers ?? 0 },
    });
  });
}
