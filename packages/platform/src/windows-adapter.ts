import path from 'node:path';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BasePlatformAdapter } from './base-adapter.js';
import { OSPlatform, AutoStartOptions } from './types.js';

const execFileAsync = promisify(execFile);

export class WindowsPlatformAdapter extends BasePlatformAdapter {
  readonly platform: OSPlatform = 'win32';

  public getConfigDir(): string {
    if (process.env.CODESYNC_CONFIG_DIR) {
      if (!fs.existsSync(process.env.CODESYNC_CONFIG_DIR)) {
        fs.mkdirSync(process.env.CODESYNC_CONFIG_DIR, { recursive: true });
      }
      return process.env.CODESYNC_CONFIG_DIR;
    }
    const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || 'C:\\Users\\Default', 'AppData', 'Roaming');
    const configDir = path.join(appData, 'CodeSync');
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
    return configDir;
  }

  public async openExternalUrl(url: string): Promise<boolean> {
    try {
      await execFileAsync('cmd.exe', ['/c', 'start', '', url]);
      return true;
    } catch {
      try {
        await execFileAsync('powershell.exe', ['-Command', `Start-Process "${url}"`]);
        return true;
      } catch {
        return false;
      }
    }
  }

  private readonly startupKey = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
  private readonly startupName = 'Codiwi';

  public async configureAutostart(opts: AutoStartOptions): Promise<boolean> {
    try {
      if (opts.enabled) {
        const command = `"${opts.appPath || process.execPath}" --background`;
        await execFileAsync('reg.exe', ['add', this.startupKey, '/v', this.startupName, '/t', 'REG_SZ', '/d', command, '/f']);
      } else if (await this.isAutostartEnabled()) {
        await execFileAsync('reg.exe', ['delete', this.startupKey, '/v', this.startupName, '/f']);
      }
      return true;
    } catch {
      return false;
    }
  }

  public async isAutostartEnabled(): Promise<boolean> {
    try {
      await execFileAsync('reg.exe', ['query', this.startupKey, '/v', this.startupName]);
      return true;
    } catch {
      return false;
    }
  }

  public async sendNativeNotification(title: string, message: string): Promise<boolean> {
    const literal = (value: string) => "'" + value.replace(/'/g, "''") + "'";
    try {
      const script = `
        Add-Type -AssemblyName System.Windows.Forms
        Add-Type -AssemblyName System.Drawing
        $notification = New-Object System.Windows.Forms.NotifyIcon
        try {
          $notification.Icon = [System.Drawing.SystemIcons]::Information
          $notification.BalloonTipTitle = ${literal(title)}
          $notification.BalloonTipText = ${literal(message)}
          $notification.Visible = $true
          $notification.ShowBalloonTip(5000)
          Start-Sleep -Seconds 6
        } finally {
          $notification.Dispose()
        }
      `;
      await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { windowsHide: true });
      return true;
    } catch {
      return false;
    }
  }

  public async encryptSecret(plaintext: string): Promise<string> {
    try {
      const script = `
        Add-Type -AssemblyName System.Security
        $bytes = [System.Text.Encoding]::UTF8.GetBytes('${plaintext.replace(/'/g, "''")}')
        $protected = [System.Security.Cryptography.ProtectedData]::Protect($bytes, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
        [Convert]::ToBase64String($protected)
      `;
      const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', script]);
      const b64 = stdout.trim();
      if (b64) {
        return JSON.stringify({ algo: 'dpapi-current-user', data: b64 });
      }
    } catch {}
    return super.encryptSecret(plaintext);
  }

  public async decryptSecret(ciphertext: string): Promise<string> {
    try {
      const parsed = JSON.parse(ciphertext);
      if (parsed.algo === 'dpapi-current-user' && parsed.data) {
        const script = `
          Add-Type -AssemblyName System.Security
          $protected = [Convert]::FromBase64String('${parsed.data}')
          $plain = [System.Security.Cryptography.ProtectedData]::Unprotect($protected, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)
          [System.Text.Encoding]::UTF8.GetString($plain)
        `;
        const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-Command', script]);
        return stdout.trim();
      }
    } catch {}
    return super.decryptSecret(ciphertext);
  }
}
