import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BasePlatformAdapter } from './base-adapter.js';
import { OSPlatform, AutoStartOptions } from './types.js';

const execFileAsync = promisify(execFile);

export class MacOSPlatformAdapter extends BasePlatformAdapter {
  readonly platform: OSPlatform = 'darwin';

  public getConfigDir(): string {
    if (process.env.CODESYNC_CONFIG_DIR) return process.env.CODESYNC_CONFIG_DIR;
    const homeDir = os.homedir();
    const configDir = path.join(homeDir, 'Library', 'Application Support', 'CodeSync');
    if (!fs.existsSync(configDir)) {
      fs.mkdirSync(configDir, { recursive: true });
    }
    return configDir;
  }

  public async openExternalUrl(url: string): Promise<boolean> {
    try {
      await execFileAsync('open', [url]);
      return true;
    } catch {
      return false;
    }
  }

  public async configureAutostart(opts: AutoStartOptions): Promise<boolean> {
    const homeDir = os.homedir();
    const plistDir = path.join(homeDir, 'Library', 'LaunchAgents');
    const plistPath = path.join(plistDir, 'com.codesync.desktop.plist');
    const appPath = opts.appPath || process.execPath;

    try {
      if (opts.enabled) {
        if (!fs.existsSync(plistDir)) {
          fs.mkdirSync(plistDir, { recursive: true });
        }
        const plistContent = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>com.codesync.desktop</string>
    <key>ProgramArguments</key>
    <array>
        <string>${appPath}</string>
        <string>--background</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
</dict>
</plist>`;
        fs.writeFileSync(plistPath, plistContent, 'utf-8');
      } else {
        if (fs.existsSync(plistPath)) {
          fs.unlinkSync(plistPath);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  public async isAutostartEnabled(): Promise<boolean> {
    const homeDir = os.homedir();
    const plistPath = path.join(homeDir, 'Library', 'LaunchAgents', 'com.codesync.desktop.plist');
    return fs.existsSync(plistPath);
  }

  public async sendNativeNotification(title: string, message: string): Promise<boolean> {
    try {
      const script = `display notification "${message.replace(/"/g, '\\"')}" with title "${title.replace(/"/g, '\\"')}"`;
      await execFileAsync('osascript', ['-e', script]);
      return true;
    } catch {
      return false;
    }
  }
}
