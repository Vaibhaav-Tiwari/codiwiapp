import path from 'node:path';
import fs from 'node:fs';
import { logger } from './logger.service.js';

export interface LocalWorkspace {
  workspaceId: string;
  projectPath: string;
  registeredAt: string;
}

export class WorkspaceService {
  private currentWorkspace: LocalWorkspace | null = null;

  public canonicalize(targetPath: string): string {
    const resolved = path.resolve(targetPath);
    if (fs.existsSync(resolved)) {
      try {
        return fs.realpathSync(resolved);
      } catch {
        return resolved;
      }
    }

    const dir = path.dirname(resolved);
    if (fs.existsSync(dir)) {
      try {
        return path.join(fs.realpathSync(dir), path.basename(resolved));
      } catch {
        return resolved;
      }
    }

    return resolved;
  }

  public resolveWorkspacePath(requestedPath: string): string {
    const resolvedPath = this.canonicalize(requestedPath);

    if (!fs.existsSync(resolvedPath)) {
      throw new Error(`Workspace path does not exist: ${resolvedPath}`);
    }

    const stat = fs.statSync(resolvedPath);
    if (!stat.isDirectory()) {
      throw new Error(`Workspace path is not a directory: ${resolvedPath}`);
    }

    return resolvedPath;
  }

  public isPathInsideWorkspace(workspaceRoot: string, targetPath: string): boolean {
    const rootCanonical = this.canonicalize(workspaceRoot);
    const targetCanonical = this.canonicalize(targetPath);

    const relative = path.relative(rootCanonical, targetCanonical);
    return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
  }

  public toWorkspaceRelativePath(workspaceRoot: string, absolutePath: string): string | null {
    const rootCanonical = this.canonicalize(workspaceRoot);
    const targetCanonical = this.canonicalize(absolutePath);

    if (!this.isPathInsideWorkspace(rootCanonical, targetCanonical)) {
      return null;
    }

    const relativePath = path.relative(rootCanonical, targetCanonical);
    return relativePath.replace(/\\/g, '/');
  }

  public registerWorkspace(projectPath: string, workspaceIdOverride?: string): LocalWorkspace {
    const resolvedPath = this.resolveWorkspacePath(projectPath);
    const workspaceId = workspaceIdOverride || `ws_${Buffer.from(resolvedPath).toString('hex').slice(0, 12)}`;

    const workspace: LocalWorkspace = {
      workspaceId,
      projectPath: resolvedPath,
      registeredAt: new Date().toISOString(),
    };

    this.currentWorkspace = workspace;
    logger.info('Workspace registered successfully', { workspaceId, projectPath: resolvedPath });
    return workspace;
  }

  public getCurrentWorkspace(): LocalWorkspace | null {
    return this.currentWorkspace;
  }

  public clearWorkspace(): void {
    const previous = this.currentWorkspace;
    this.currentWorkspace = null;
    if (previous) {
      logger.info('Workspace cleared', { workspaceId: previous.workspaceId });
    }
  }
}
