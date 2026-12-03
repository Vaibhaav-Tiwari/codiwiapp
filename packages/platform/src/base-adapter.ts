import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { IPlatformAdapter, OSPlatform, PlatformInfo, ProcessResourceUsage, AutoStartOptions } from './types.js';

const execFileAsync = promisify(execFile);

export abstract class BasePlatformAdapter implements IPlatformAdapter {
  abstract readonly platform: OSPlatform;

  public getPlatformInfo(): PlatformInfo {
    return {
      platform: this.platform,
      computerName: this.getComputerName(),
      osRelease: os.release(),
      arch: os.arch(),
      isWindows: this.platform === 'win32',
      isMacOS: this.platform === 'darwin',
      configDir: this.getConfigDir(),
    };
  }

  public getComputerName(): string {
    return os.hostname() || 'CodeSync-Computer';
  }

  abstract getConfigDir(): string;
  abstract openExternalUrl(url: string): Promise<boolean>;
  abstract configureAutostart(opts: AutoStartOptions): Promise<boolean>;
  abstract isAutostartEnabled(): Promise<boolean>;
  abstract sendNativeNotification(title: string, message: string): Promise<boolean>;

  public async getResourceUsage(): Promise<ProcessResourceUsage> {
    const memUsage = process.memoryUsage();
    const memoryMb = Math.round((memUsage.rss / (1024 * 1024)) * 10) / 10;

    const cpuUsage = process.cpuUsage();
    const userMs = cpuUsage.user / 1000;
    const systemMs = cpuUsage.system / 1000;
    const uptimeSec = process.uptime() || 1;
    const cpuPercent = Math.min(100, Math.round(((userMs + systemMs) / (uptimeSec * 1000)) * 100 * 10) / 10);

    return {
      memoryMb,
      cpuPercent,
      pid: process.pid,
    };
  }

  public sanitizePath(targetPath: string): string {
    const normalized = targetPath.replace(/\\/g, '/');
    if (this.platform === 'darwin' || this.platform === 'linux' || normalized.startsWith('/')) {
      return path.posix.normalize(normalized);
    }
    return path.win32.normalize(normalized).replace(/\\/g, '/');
  }

  public async encryptSecret(plaintext: string): Promise<string> {
    const salt = crypto.randomBytes(16);
    const iv = crypto.randomBytes(12);
    const key = crypto.scryptSync(this.getMachineSecret(), salt, 32);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return JSON.stringify({
      algo: 'aes-256-gcm',
      salt: salt.toString('hex'),
      iv: iv.toString('hex'),
      tag: tag.toString('hex'),
      data: encrypted.toString('hex'),
    });
  }

  public async decryptSecret(ciphertext: string): Promise<string> {
    try {
      const parsed = JSON.parse(ciphertext);
      if (parsed.algo === 'aes-256-gcm') {
        const salt = Buffer.from(parsed.salt, 'hex');
        const iv = Buffer.from(parsed.iv, 'hex');
        const tag = Buffer.from(parsed.tag, 'hex');
        const data = Buffer.from(parsed.data, 'hex');
        const key = crypto.scryptSync(this.getMachineSecret(), salt, 32);
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
        decipher.setAuthTag(tag);
        return decipher.update(data) + decipher.final('utf8');
      }
      return ciphertext;
    } catch {
      return ciphertext;
    }
  }

  protected getMachineSecret(): string {
    try {
      const u = os.userInfo();
      return `${u.username || 'user'}-${os.hostname() || 'host'}-CodeSync-SecretKey`;
    } catch {
      return `${os.hostname() || 'host'}-CodeSync-SecretKey`;
    }
  }
}
