import { CodingEnvironmentAdapter } from '@codesync/adapter-sdk';
import { logger } from './logger.service.js';

export class AdapterRegistry {
  private adapters: Map<string, CodingEnvironmentAdapter> = new Map();

  public registerAdapter(adapter: CodingEnvironmentAdapter): void {
    if (!adapter || !adapter.providerId) {
      throw new Error('Invalid adapter instance: providerId is required');
    }

    this.adapters.set(adapter.providerId, adapter);
    logger.info('Registered coding environment adapter', { providerId: adapter.providerId });
  }

  public getAdapters(): CodingEnvironmentAdapter[] {
    return Array.from(this.adapters.values());
  }

  public getAdapter(providerId: string): CodingEnvironmentAdapter | undefined {
    return this.adapters.get(providerId);
  }

  public clearAdapters(): void {
    this.adapters.clear();
  }
}
