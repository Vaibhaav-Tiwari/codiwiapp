export type OSPlatform = 'win32' | 'darwin' | 'linux';

export interface ProcessResourceUsage {
  memoryMb: number;
  cpuPercent: number;
  pid: number;
}

export interface AutoStartOptions {
  enabled: boolean;
  appPath?: string;
  args?: string[];
}

export interface PlatformInfo {
  platform: OSPlatform;
  computerName: string;
  osRelease: string;
  arch: string;
  isWindows: boolean;
  isMacOS: boolean;
  configDir: string;
}

export interface IPlatformAdapter {
  readonly platform: OSPlatform;
  getPlatformInfo(): PlatformInfo;
  getComputerName(): string;
  getConfigDir(): string;
  openExternalUrl(url: string): Promise<boolean>;
  configureAutostart(opts: AutoStartOptions): Promise<boolean>;
  isAutostartEnabled(): Promise<boolean>;
  getResourceUsage(): Promise<ProcessResourceUsage>;
  sendNativeNotification(title: string, message: string): Promise<boolean>;
  sanitizePath(targetPath: string): string;
  encryptSecret(plaintext: string): Promise<string>;
  decryptSecret(ciphertext: string): Promise<string>;
}
