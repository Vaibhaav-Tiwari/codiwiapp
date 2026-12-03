import { EventEmitter } from 'node:events';
import { CodeChangeSet, ChangeSetCreatedEvent } from '@codesync/protocol';
import { logger } from './logger.service.js';

export interface ChangeSetQueueOptions {
  maxQueueSize?: number; // Default 50
}

export class BoundedChangeSetQueue extends EventEmitter {
  private queue: ChangeSetCreatedEvent[] = [];
  private maxQueueSize: number;
  private isBlocked: boolean = false;

  constructor(options?: ChangeSetQueueOptions) {
    super();
    this.maxQueueSize = options?.maxQueueSize || 50;
  }

  public enqueue(event: ChangeSetCreatedEvent): boolean {
    if (this.queue.length >= this.maxQueueSize) {
      this.isBlocked = true;
      logger.error('SYNC_BLOCKED: Bounded ChangeSet queue full! Blocking offline sync to prevent code loss', {
        changeSetId: event.changeSet.changeSetId,
        queueLength: this.queue.length,
      });
      this.emit('syncBlocked', {
        error: 'SYNC_BLOCKED: ChangeSet queue limit reached while offline',
        changeSetId: event.changeSet.changeSetId,
      });
      return false;
    }

    this.queue.push(event);
    logger.info('Enqueued offline ChangeSet', { changeSetId: event.changeSet.changeSetId, queueSize: this.queue.length });
    return true;
  }

  public flush(sendFn: (event: ChangeSetCreatedEvent) => void): number {
    let flushedCount = 0;
    while (this.queue.length > 0) {
      const item = this.queue.shift();
      if (item) {
        sendFn(item);
        flushedCount++;
      }
    }
    if (this.isBlocked) {
      this.isBlocked = false;
      this.emit('syncUnblocked');
    }
    logger.info(`Flushed ${flushedCount} pending offline ChangeSets`);
    return flushedCount;
  }

  public isSyncBlocked(): boolean {
    return this.isBlocked;
  }

  public size(): number {
    return this.queue.length;
  }

  public clear(): void {
    this.queue = [];
    this.isBlocked = false;
  }
}
