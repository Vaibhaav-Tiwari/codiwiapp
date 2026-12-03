export interface Logger {
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, error?: Error | unknown, context?: Record<string, unknown>): void;
}

class SafeLogger implements Logger {
  private sanitizeContext(context?: Record<string, unknown>): Record<string, unknown> | undefined {
    if (!context) return undefined;
    const sanitized: Record<string, unknown> = {};

    for (const [key, value] of Object.entries(context)) {
      const lowerKey = key.toLowerCase();
      if (
        lowerKey.includes('token') ||
        lowerKey.includes('password') ||
        lowerKey.includes('secret') ||
        lowerKey.includes('cookie') ||
        lowerKey.includes('key') ||
        lowerKey.includes('auth') ||
        lowerKey.includes('prompt')
      ) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = value;
      }
    }

    return sanitized;
  }

  info(message: string, context?: Record<string, unknown>): void {
    const safeCtx = this.sanitizeContext(context);
    console.log(`[INFO] [${new Date().toISOString()}] ${message}`, safeCtx ? JSON.stringify(safeCtx) : '');
  }

  warn(message: string, context?: Record<string, unknown>): void {
    const safeCtx = this.sanitizeContext(context);
    console.warn(`[WARN] [${new Date().toISOString()}] ${message}`, safeCtx ? JSON.stringify(safeCtx) : '');
  }

  error(message: string, error?: Error | unknown, context?: Record<string, unknown>): void {
    const safeCtx = this.sanitizeContext(context);
    const errMessage = error instanceof Error ? error.message : String(error || '');
    console.error(`[ERROR] [${new Date().toISOString()}] ${message} ${errMessage}`, safeCtx ? JSON.stringify(safeCtx) : '');
  }
}

export const logger: Logger = new SafeLogger();
