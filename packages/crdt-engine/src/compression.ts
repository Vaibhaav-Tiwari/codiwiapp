import zlib from 'node:zlib';

export interface CompressionResult {
  data: Uint8Array;
  originalBytes: number;
  compressedBytes: number;
  ratio: number;
  algorithm: 'deflate' | 'identity';
}

/**
 * Minimum byte threshold before applying compression.
 * Deltas smaller than 64 bytes don't benefit from compression framing.
 */
const MIN_COMPRESSION_THRESHOLD_BYTES = 64;

/**
 * Compresses binary CRDT delta updates or string patches using DEFLATE.
 * If the payload is smaller than threshold or compression doesn't yield reduction,
 * it returns the original with algorithm 'identity'.
 */
export function compressDelta(input: Uint8Array | string): CompressionResult {
  const buffer = typeof input === 'string' ? Buffer.from(input, 'utf-8') : Buffer.from(input);
  const originalBytes = buffer.byteLength;

  if (originalBytes < MIN_COMPRESSION_THRESHOLD_BYTES) {
    return {
      data: new Uint8Array(buffer),
      originalBytes,
      compressedBytes: originalBytes,
      ratio: 1.0,
      algorithm: 'identity',
    };
  }

  try {
    const compressed = zlib.deflateSync(buffer, { level: 6 });
    if (compressed.byteLength < originalBytes) {
      return {
        data: new Uint8Array(compressed),
        originalBytes,
        compressedBytes: compressed.byteLength,
        ratio: Number((compressed.byteLength / originalBytes).toFixed(3)),
        algorithm: 'deflate',
      };
    }
  } catch {
    // Fallback to identity on compression error
  }

  return {
    data: new Uint8Array(buffer),
    originalBytes,
    compressedBytes: originalBytes,
    ratio: 1.0,
    algorithm: 'identity',
  };
}

/**
 * Decompresses previously compressed delta updates.
 */
export function decompressDelta(data: Uint8Array, algorithm: 'deflate' | 'identity' = 'deflate'): Uint8Array {
  if (algorithm === 'identity') {
    return data;
  }
  const decompressed = zlib.inflateSync(Buffer.from(data));
  return new Uint8Array(decompressed);
}

/**
 * Helper to compress unified text diff patch to base64 for compact JSON wire transfer.
 */
export function compressPatch(patch: string): { compressedBase64: string; originalSize: number; compressedSize: number } {
  const result = compressDelta(patch);
  return {
    compressedBase64: Buffer.from(result.data).toString('base64'),
    originalSize: result.originalBytes,
    compressedSize: result.compressedBytes,
  };
}

/**
 * Helper to decompress base64 text patch back into unified diff string.
 */
export function decompressPatch(compressedBase64: string, algorithm: 'deflate' | 'identity' = 'deflate'): string {
  const buf = Buffer.from(compressedBase64, 'base64');
  const decompressed = decompressDelta(buf, algorithm);
  return Buffer.from(decompressed).toString('utf-8');
}
