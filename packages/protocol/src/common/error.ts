/**
 * Protocol Error structure definition.
 * Standardized for WebSocket and IPC communication.
 */
export interface ProtocolError {
  code: string;
  message: string;
  details?: Record<string, unknown>;
  timestamp: string;
}
