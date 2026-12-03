import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { PackageManagerType } from '@codesync/protocol';
import { logger } from './logger.service.js';

export interface DependencySyncPolicy {
  autoInstallDependencies: boolean;
  allowlistCommands: string[];
}

export interface DependencySyncResult {
  success: boolean;
  packageManager: PackageManagerType;
  commandExecuted?: string;
  output?: string;
  error?: string;
  status: 'SYNCHRONIZED' | 'NEEDS_ACTION' | 'REJECTED' | 'FAILED';
}

export class DependencySyncService {
  private defaultPolicy: DependencySyncPolicy = {
    autoInstallDependencies: true,
    allowlistCommands: [
      'pnpm install',
      'pnpm install --frozen-lockfile',
      'npm install',
      'npm ci',
      'yarn install',
      'yarn install --frozen-lockfile',
      'bun install',
      'pip install -r requirements.txt',
      'poetry install',
      'go mod download',
      'cargo fetch',
    ],
  };

  public isCommandAllowlisted(cmd: string): boolean {
    const trimmed = cmd.trim();
    // Security check against shell injection characters
    if (/[;&|`$><]/.test(trimmed)) {
      return false;
    }
    return this.defaultPolicy.allowlistCommands.includes(trimmed);
  }

  public async syncDependencies(
    workspaceRoot: string,
    packageManager: PackageManagerType,
    customPolicy?: Partial<DependencySyncPolicy>
  ): Promise<DependencySyncResult> {
    const policy = { ...this.defaultPolicy, ...customPolicy };

    if (!policy.autoInstallDependencies) {
      return {
        success: false,
        packageManager,
        status: 'NEEDS_ACTION',
        error: 'Policy disables auto installation of dependencies',
      };
    }

    if (packageManager === 'unknown') {
      return {
        success: false,
        packageManager: 'unknown',
        status: 'NEEDS_ACTION',
        error: 'UNSUPPORTED_PACKAGE_MANAGER: Cannot determine package manager for project',
      };
    }

    const commandStr = this.getSafeCommandForPackageManager(packageManager);
    if (!commandStr || !this.isCommandAllowlisted(commandStr)) {
      logger.warn('Dependency sync command rejected: Not in security allowlist', {
        packageManager,
        commandStr,
      });
      return {
        success: false,
        packageManager,
        commandExecuted: commandStr,
        status: 'REJECTED',
        error: `SECURITY_REJECTED: Command "${commandStr}" is not in approved allowlist`,
      };
    }

    logger.info('Executing safe dependency sync command', { workspaceRoot, packageManager, commandStr });

    const parts = commandStr.split(' ');
    const bin = parts[0];
    const args = parts.slice(1);

    return new Promise((resolve) => {
      // Execute directly via execFile without shell parser to prevent injection
      execFile(
        bin,
        args,
        {
          cwd: workspaceRoot,
          timeout: 60000, // 60s timeout
          env: { ...process.env, FORCE_COLOR: '0' },
        },
        (err, stdout, stderr) => {
          if (err) {
            logger.warn('Dependency sync command failed', { packageManager, error: err.message });
            resolve({
              success: false,
              packageManager,
              commandExecuted: commandStr,
              output: stdout ? stdout.toString().slice(-2000) : undefined,
              error: err.message || stderr?.toString() || 'Dependency installation failed',
              status: 'FAILED',
            });
          } else {
            logger.info('Dependency sync completed successfully', { packageManager, commandStr });
            resolve({
              success: true,
              packageManager,
              commandExecuted: commandStr,
              output: stdout ? stdout.toString().slice(-2000) : undefined,
              status: 'SYNCHRONIZED',
            });
          }
        }
      );
    });
  }

  private getSafeCommandForPackageManager(pm: PackageManagerType): string {
    switch (pm) {
      case 'pnpm':
        return 'pnpm install';
      case 'npm':
        return 'npm install';
      case 'yarn':
        return 'yarn install';
      case 'bun':
        return 'bun install';
      case 'pip':
        return 'pip install -r requirements.txt';
      case 'poetry':
        return 'poetry install';
      case 'go':
        return 'go mod download';
      case 'cargo':
        return 'cargo fetch';
      default:
        return 'npm install';
    }
  }
}
