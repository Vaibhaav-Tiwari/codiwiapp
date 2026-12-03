import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  deriveWorkspaceKey,
  computeWorkspaceFingerprint,
  encryptPayload,
  decryptPayload,
  verifySecuritySubsystem,
} from '../src/e2ee.js';

test('E2EE - Key derivation and fingerprint formatting', () => {
  const secretA = 'secret-workspace-token-123';
  const secretB = 'secret-workspace-token-456';

  const keyA = deriveWorkspaceKey(secretA);
  const keyB = deriveWorkspaceKey(secretB);

  assert.equal(keyA.length, 32);
  assert.equal(keyB.length, 32);
  assert.notDeepEqual(keyA, keyB);

  const fpA = computeWorkspaceFingerprint(keyA);
  const fpB = computeWorkspaceFingerprint(keyB);

  assert.match(fpA, /^[0-9A-F]{4}(-[0-9A-F]{4}){7}$/);
  assert.notEqual(fpA, fpB);
});

test('E2EE - AES-256-GCM authenticated encryption and decryption', () => {
  const secret = 'prod-workspace-secret-7788';
  const key = deriveWorkspaceKey(secret);

  const payload = 'const secretConfig = { apiToken: "sk-live-9928174" };';
  const envelope = encryptPayload(payload, key);

  assert.equal(envelope.algo, 'AES-256-GCM');
  assert.ok(envelope.iv);
  assert.ok(envelope.ciphertext);
  assert.ok(envelope.tag);
  assert.notEqual(envelope.ciphertext, payload);

  const decryptedBytes = decryptPayload(envelope, key);
  const decryptedText = Buffer.from(decryptedBytes).toString('utf-8');
  assert.equal(decryptedText, payload);
});

test('E2EE - Tampered ciphertext or wrong key rejection', () => {
  const key1 = deriveWorkspaceKey('key-one');
  const key2 = deriveWorkspaceKey('key-two');

  const envelope = encryptPayload('super-sensitive-code', key1);

  // Wrong key should throw tag mismatch
  assert.throws(() => {
    decryptPayload(envelope, key2);
  });

  // Tampered ciphertext should throw
  const tamperedEnvelope = {
    ...envelope,
    ciphertext: Buffer.from('tampered').toString('base64'),
  };
  assert.throws(() => {
    decryptPayload(tamperedEnvelope, key1);
  });
});

test('E2EE - Security verification probe', () => {
  const result = verifySecuritySubsystem('test-probe-key');
  assert.equal(result.valid, true);
  assert.equal(result.algorithm, 'AES-256-GCM');
  assert.equal(result.keyDerivationRounds, 100_000);
  assert.equal(result.roundtripMatches, true);
  assert.ok(result.fingerprint);
});
