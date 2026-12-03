import crypto from 'node:crypto';

export function computeSha256(content: string | Buffer): string {
  return 'sha256:' + crypto.createHash('sha256').update(content).digest('hex');
}

export function isBinaryBuffer(buffer: Buffer): boolean {
  const len = Math.min(buffer.length, 8192);
  for (let i = 0; i < len; i++) {
    if (buffer[i] === 0) return true;
  }
  return false;
}

export const SENSITIVE_PATTERNS = [
  /\.env(\..*)?$/i,
  /credentials/i,
  /id_rsa/i,
  /id_ed25519/i,
  /\.(pem|key|pfx|p12|pkcs12|kdbx|secret|token)$/i,
  /aws_credentials/i,
  /service-account.*\.json$/i,
];

export function isSensitiveFile(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, '/');
  const filename = normalized.split('/').pop() || '';
  return SENSITIVE_PATTERNS.some((pattern) => pattern.test(filename) || pattern.test(normalized));
}

export function createUnifiedPatch(
  filename: string,
  oldContent: string,
  newContent: string
): string {
  if (oldContent === newContent) return '';

  const oldLines = oldContent ? oldContent.split(/\r?\n/) : [];
  const newLines = newContent ? newContent.split(/\r?\n/) : [];

  const patchHeader = [
    `--- a/${filename}`,
    `+++ b/${filename}`,
    `@@ -1,${oldLines.length} +1,${newLines.length} @@`,
  ];

  const lines: string[] = [];
  let i = 0;
  let j = 0;

  while (i < oldLines.length || j < newLines.length) {
    if (i < oldLines.length && j < newLines.length && oldLines[i] === newLines[j]) {
      lines.push(` ${oldLines[i]}`);
      i++;
      j++;
    } else if (
      j < newLines.length &&
      (i >= oldLines.length || !oldLines.slice(i, i + 5).includes(newLines[j]))
    ) {
      lines.push(`+${newLines[j]}`);
      j++;
    } else if (i < oldLines.length) {
      lines.push(`-${oldLines[i]}`);
      i++;
    }
  }

  return [...patchHeader, ...lines].join('\n');
}

export function applyUnifiedPatch(oldContent: string, patchStr: string): string | null {
  if (!patchStr || patchStr.trim() === '') return oldContent;

  const oldLines = oldContent ? oldContent.split(/\r?\n/) : [];
  const patchLines = patchStr.split(/\r?\n/);

  const resultLines: string[] = [];
  let oldIdx = 0;

  for (const line of patchLines) {
    if (line.startsWith('---') || line.startsWith('+++') || line.startsWith('@@')) {
      continue;
    }
    if (line.startsWith(' ')) {
      const expected = line.slice(1);
      if (oldIdx < oldLines.length && oldLines[oldIdx] === expected) {
        resultLines.push(oldLines[oldIdx]);
        oldIdx++;
      } else {
        return null; // Context line mismatch
      }
    } else if (line.startsWith('-')) {
      const expected = line.slice(1);
      if (oldIdx < oldLines.length && oldLines[oldIdx] === expected) {
        oldIdx++;
      } else {
        return null; // Deletion line mismatch
      }
    } else if (line.startsWith('+')) {
      const added = line.slice(1);
      resultLines.push(added);
    }
  }

  while (oldIdx < oldLines.length) {
    resultLines.push(oldLines[oldIdx]);
    oldIdx++;
  }

  return resultLines.join('\n');
}

