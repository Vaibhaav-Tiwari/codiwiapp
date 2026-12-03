import { ISO8601Timestamp, ProviderId } from '../common/types.js';
import { ProtocolError } from '../common/error.js';

export interface ConnectionHelloEvent {
  accessKey?: string;
  durableSync?: boolean;
  type: 'connection:hello';
  sessionId: string;
  developerId: string;
  workspaceId: string;
  providerId: ProviderId;
  clientVersion: string;
  timestamp: ISO8601Timestamp;
}

export interface ConnectionAckEvent {
  type: 'connection:ack';
  durableSync?: boolean;
  sessionId: string;
  workspaceId: string;
  serverVersion: string;
  timestamp: ISO8601Timestamp;
}

export interface ConnectionErrorEvent {
  type: 'connection:error';
  sessionId?: string;
  error: ProtocolError;
  timestamp: ISO8601Timestamp;
}

export type ConnectionEvent =
  | ConnectionHelloEvent
  | ConnectionAckEvent
  | ConnectionErrorEvent;
