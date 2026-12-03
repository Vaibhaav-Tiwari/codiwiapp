/**
 * @codesync/protocol
 * Core protocol contracts, WebSocket events, and error definitions.
 */

export * from './common/error.js';
export * from './common/types.js';
export * from './events/connection.js';
export * from './events/presence.js';
export * from './events/task.js';
export * from './events/file.js';
export * from './events/context.js';
export * from './events/validation.js';
export * from './events/lease.js';
export * from './events/dependency.js';
export * from './events/worktree.js';
export * from './events/conflict.js';
export * from './events/coding.js';
export * from './events/changeset.js';
export * from './events/project-health.js';
export * from './activity.js';
export * from './pairing.js';

export type CodeSyncProtocolEvent =
  | import('./events/connection.js').ConnectionEvent
  | import('./events/presence.js').PresenceEvent
  | import('./events/task.js').TaskEvent
  | import('./events/file.js').FileEvent
  | import('./events/context.js').ContextEvent
  | import('./events/validation.js').ValidationEvent
  | import('./events/lease.js').FileLeaseEvent
  | import('./events/dependency.js').DependencyEvent
  | import('./events/worktree.js').WorktreeEvent
  | import('./events/conflict.js').ConflictAnalysisEvent
  | import('./events/coding.js').CodingEvent
  | import('./events/changeset.js').ChangeSetEvent
  | import('./events/project-health.js').ProjectHealthEvent
  | import('./activity.js').ActivityEvent;
