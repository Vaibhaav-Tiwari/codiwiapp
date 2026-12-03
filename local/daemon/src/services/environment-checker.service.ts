import fs from 'node:fs';
import path from 'node:path';
import { EnvironmentInfo } from '@codesync/protocol';
import { logger } from './logger.service.js';

export interface EnvironmentCompatibilityResult {
  compatible: boolean;
  environmentInfo: EnvironmentInfo;
  issues: string[];
}

export class EnvironmentCheckerService {
  public checkCompatibility(workspaceRoot: string): EnvironmentCompatibilityResult {
    const nodeVersion = process.version; // e.g. "v20.11.0"
    const platform = process.platform;
    const osRelease = process.arch;
    const issues: string[] = [];

    let nodeRequired: string | undefined = undefined;
    let nodeCompatible = true;

    if (workspaceRoot && fs.existsSync(workspaceRoot)) {
      // 1. Check package.json "engines.node"
      const pkgJsonPath = path.join(workspaceRoot, 'package.json');
      if (fs.existsSync(pkgJsonPath)) {
        try {
          const raw = fs.readFileSync(pkgJsonPath, 'utf-8');
          const parsed = JSON.parse(raw);
          if (parsed.engines && typeof parsed.engines.node === 'string') {
            nodeRequired = parsed.engines.node;
          }
        } catch {
          // ignore parsing error
        }
      }

      // 2. Fallback check .nvmrc or .node-version
      if (!nodeRequired) {
        const nvmrcPath = path.join(workspaceRoot, '.nvmrc');
        const nodeVerPath = path.join(workspaceRoot, '.node-version');
        if (fs.existsSync(nvmrcPath)) {
          try {
            nodeRequired = fs.readFileSync(nvmrcPath, 'utf-8').trim();
          } catch {
            // ignore
          }
        } else if (fs.existsSync(nodeVerPath)) {
          try {
            nodeRequired = fs.readFileSync(nodeVerPath, 'utf-8').trim();
          } catch {
            // ignore
          }
        }
      }

      // 3. Evaluate version compatibility
      if (nodeRequired) {
        const currentMajor = this.parseMajorVersion(nodeVersion);
        const requiredMajor = this.parseMajorVersion(nodeRequired);

        if (currentMajor !== null && requiredMajor !== null && currentMajor < requiredMajor) {
          nodeCompatible = false;
          const cleanCurrentNode = nodeVersion.replace(/^v/, '');
          issues.push(
            `Environment mismatch: Node ${cleanCurrentNode} detected, project requires Node ${nodeRequired}`
          );
          logger.warn('Environment mismatch detected', {
            currentNode: cleanCurrentNode,
            requiredNode: nodeRequired,
          });
        }
      }
    }

    const environmentInfo: EnvironmentInfo = {
      nodeVersion,
      nodeRequired,
      nodeCompatible,
      platform,
      osRelease,
    };

    return {
      compatible: nodeCompatible,
      environmentInfo,
      issues,
    };
  }

  private parseMajorVersion(versionStr: string): number | null {
    if (!versionStr) return null;
    const match = versionStr.match(/(\d+)/);
    return match ? parseInt(match[1], 10) : null;
  }
}
