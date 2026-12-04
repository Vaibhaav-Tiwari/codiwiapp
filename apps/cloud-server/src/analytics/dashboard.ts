import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { desktopLaunchRanges, type CodiwiDatabase, type DesktopLaunch, type DesktopLaunchRange } from '@codesync/database';
import { createCountryLookup } from './country.js';
import { renderDashboard } from './dashboard-page.js';

const sessionCookie = '__Host-codiwi-analytics';
const sessionSeconds = 30 * 24 * 60 * 60;
const timeZone = 'Asia/Kolkata';
const dayOffsetMinutes = 330;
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
  const reports = new Map<DesktopLaunchRange, { expires: number; data: ReturnType<CodiwiDatabase['getDesktopLaunchReport']> }>();
  const countryFor = createCountryLookup(app.log);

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

  app.get('/api/analytics/summary', async (req, reply) => {
    privateResponse(reply);
    const header = req.headers['x-admin-key'];
    const configuredKey = process.env.ADMIN_API_KEY;
    const apiAccess = configuredKey && typeof header === 'string' && matchesHash(hash(header), hash(configuredKey));
    if (!apiAccess && !await sessionHash(req)) return reply.code(401).send({ error: 'Sign in to view analytics.' });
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
