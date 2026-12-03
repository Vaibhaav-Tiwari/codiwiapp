import { IPlatformAdapter, OSPlatform } from './types.js';
import { WindowsPlatformAdapter } from './windows-adapter.js';
import { MacOSPlatformAdapter } from './macos-adapter.js';
import { BasePlatformAdapter } from './base-adapter.js';

class DefaultLinuxPlatformAdapter extends BasePlatformAdapter {
  readonly platform: OSPlatform = 'linux';

  public getConfigDir(): string {
    if (process.env.CODESYNC_CONFIG_DIR) return process.env.CODESYNC_CONFIG_DIR;
    const home = process.env.HOME || '/root';
    return process.env.XDG_CONFIG_HOME || `${home}/.config/CodeSync`;
  }

  public async openExternalUrl(url: string): Promise<boolean> {
    try {
      const { execFile } = await import('node:child_process');
      const { promisify } = await import('node:util');
      const execFileAsync = promisify(execFile);
      await execFileAsync('xdg-open', [url]);
      return true;
    } catch {
      return false;
    }
  }

  public async configureAutostart(): Promise<boolean> {
    return false;
  }

  public async isAutostartEnabled(): Promise<boolean> {
    return false;
  }

  public async sendNativeNotification(): Promise<boolean> {
    return false;
  }
}

let platformInstance: IPlatformAdapter | null = null;

export function getPlatformAdapter(overridePlatform?: OSPlatform): IPlatformAdapter {
  if (platformInstance && !overridePlatform) {
    return platformInstance;
  }

  const currentPlatform = overridePlatform || (process.platform as OSPlatform);

  let instance: IPlatformAdapter;
  if (currentPlatform === 'win32') {
    instance = new WindowsPlatformAdapter();
  } else if (currentPlatform === 'darwin') {
    instance = new MacOSPlatformAdapter();
  } else {
    instance = new DefaultLinuxPlatformAdapter();
  }

  if (!overridePlatform) {
    platformInstance = instance;
  }

  return instance;
}
