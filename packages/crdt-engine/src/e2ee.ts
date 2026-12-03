import crypto from 'node:crypto';

export interface EncryptedEnvelope {
  algo: 'AES-256-GCM';
  iv: string; // base64
  ciphertext: string; // base64
  tag: string; // base64
  fingerprint: string;
}

export interface SecurityVerification {
  valid: boolean;
  algorithm: string;
  keyDerivationRounds: number;
  fingerprint: string;
  roundtripMatches: boolean;
}

/**
 * Derives a 256-bit symmetric key from a workspace secret or invite token
 * using PBKDF2-HMAC-SHA256 with 100,000 rounds.
 */
export function deriveWorkspaceKey(secret: string, salt: string = 'codesync-workspace-v1'): Buffer {
  return crypto.pbkdf2Sync(secret, salt, 100_000, 32, 'sha256');
}

/**
 * Computes a human-verifiable 32-character hex fingerprint (Safety Number)
 * formatted in 4-character hyphenated blocks (e.g. 4F2A-891B-7CE0-23DF...).
 */
export function computeWorkspaceFingerprint(key: Buffer): string {
  const hash = crypto.createHash('sha256').update(key).digest('hex').toUpperCase();
  const sub = hash.substring(0, 32);
  const blocks = sub.match(/.{1,4}/g);
  return blocks ? blocks.join('-') : sub;
}

/**
 * Encrypts arbitrary buffer or string payload with AES-256-GCM and a unique 96-bit random IV.
 * Returns an authenticated envelope with ciphertext and authentication tag.
 */
export function encryptPayload(plaintext: Uint8Array | string, key: Buffer): EncryptedEnvelope {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const inputBuffer = typeof plaintext === 'string' ? Buffer.from(plaintext, 'utf-8') : Buffer.from(plaintext);
  const encrypted = Buffer.concat([cipher.update(inputBuffer), cipher.final()]);
  const tag = cipher.getAuthTag();
  const fingerprint = computeWorkspaceFingerprint(key);

  return {
    algo: 'AES-256-GCM',
    iv: iv.toString('base64'),
    ciphertext: encrypted.toString('base64'),
    tag: tag.toString('base64'),
    fingerprint,
  };
}

/**
 * Decrypts an authenticated envelope using the matching AES-256-GCM key and verifies its tag.
 * Throws an error if ciphertext or tag was tampered with in transit.
 */
export function decryptPayload(envelope: EncryptedEnvelope, key: Buffer): Uint8Array {
  if (envelope.algo !== 'AES-256-GCM') {
    throw new Error(`Unsupported encryption algorithm: ${envelope.algo}`);
  }
  const iv = Buffer.from(envelope.iv, 'base64');
  const tag = Buffer.from(envelope.tag, 'base64');
  const ciphertext = Buffer.from(envelope.ciphertext, 'base64');

  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return new Uint8Array(decrypted);
}

/**
 * Executes an in-memory cryptographic verification probe to validate
 * that AES-256-GCM encryption, decryption, and authentication tags function correctly.
 */
export function verifySecuritySubsystem(secret: string = 'probe-test-secret'): SecurityVerification {
  const key = deriveWorkspaceKey(secret);
  const fingerprint = computeWorkspaceFingerprint(key);
  const testSample = 'CodeSync:ZeroKnowledgeVerification:' + Date.now();
  const envelope = encryptPayload(testSample, key);
  const decrypted = decryptPayload(envelope, key);
  const decryptedStr = Buffer.from(decrypted).toString('utf-8');

  return {
    valid: decryptedStr === testSample,
    algorithm: 'AES-256-GCM',
    keyDerivationRounds: 100_000,
    fingerprint,
    roundtripMatches: decryptedStr === testSample,
  };
}
