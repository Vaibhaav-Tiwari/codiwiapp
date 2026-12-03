import fs from 'node:fs/promises';

const downloadPage = 'https://www.codiwi.com/#download';
const checkIntervalMs = 6 * 60 * 60 * 1000;
const stableVersion = /^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/;

export class DesktopUpdates {
  private timer?: NodeJS.Timeout;
  private controller?: AbortController;
  private lastNotified?: string;
  public available?: { version: string; url: string };

  constructor(
    private readonly manifestUrl: string,
    private readonly installedVersion: string,
    private readonly notificationFile: string,
    private readonly notify: (version: string) => Promise<boolean>,
  ) {}

  start(): void {
    if (this.timer) return;
    void this.check();
    this.timer = setInterval(() => void this.check(), checkIntervalMs);
    this.timer.unref();
  }

  stop(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    this.controller?.abort();
  }

  async check(): Promise<void> {
    const installed = stableVersion.exec(this.installedVersion);
    if (!installed || this.controller) return;
    const controller = new AbortController();
    this.controller = controller;
    try {
      const response = await fetch(this.manifestUrl, {
        redirect: 'error',
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });
      if (!response.ok) return;
      const manifest = await response.json();
      const version = typeof manifest?.version === 'string' ? manifest.version : '';
      const latest = stableVersion.exec(version);
      if (!latest || controller.signal.aborted) return;
      const comparison = Number(latest[1]) - Number(installed[1])
        || Number(latest[2]) - Number(installed[2])
        || Number(latest[3]) - Number(installed[3]);
      this.available = comparison > 0 ? { version, url: downloadPage } : undefined;
      if (!this.available || this.lastNotified === version) return;

      const previous = await fs.readFile(this.notificationFile, 'utf8').catch(() => '');
      if (controller.signal.aborted) return;
      this.lastNotified = version;
      if (previous === version) return;
      if (await this.notify(version)) await fs.writeFile(this.notificationFile, version, { mode: 0o600 });
    } catch {
      // A temporary outage should leave the previously verified update available.
    } finally {
      this.controller = undefined;
    }
  }
}
