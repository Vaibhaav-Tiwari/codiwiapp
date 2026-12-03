import { test } from 'node:test';
import assert from 'node:assert/strict';
import { YjsCollaborationDocument, buildDocumentId } from '../src/document.js';
import { CRDTDocManager } from '../src/manager.js';

test('CRDT Engine - Document Identity & Creation', () => {
  const docId = buildDocumentId('ws_123', 'src/auth.ts');
  assert.equal(docId, 'ws_123:src/auth.ts');

  const doc = new YjsCollaborationDocument('ws_123', 'src/auth.ts');
  assert.equal(doc.getDocumentId(), 'ws_123:src/auth.ts');
  assert.equal(doc.getWorkspaceId(), 'ws_123');
  assert.equal(doc.getFilePath(), 'src/auth.ts');
  doc.destroy();
});

test('CRDT Engine - Document Isolation Across Workspaces', () => {
  const manager = new CRDTDocManager();
  const doc1 = manager.getOrCreateDocument('ws_A', 'src/auth.ts');
  const doc2 = manager.getOrCreateDocument('ws_B', 'src/auth.ts');

  assert.notEqual(doc1.getDocumentId(), doc2.getDocumentId());
  doc1.setTextContent('console.log("A");');
  doc2.setTextContent('console.log("B");');

  assert.equal(doc1.getTextContent(), 'console.log("A");');
  assert.equal(doc2.getTextContent(), 'console.log("B");');

  manager.clearAll();
});

test('CRDT Engine - Update Generation and Application', () => {
  const docA = new YjsCollaborationDocument('ws_123', 'src/auth.ts');
  const docB = new YjsCollaborationDocument('ws_123', 'src/auth.ts');

  let capturedUpdate: Uint8Array | null = null;
  docA.onUpdate((update) => {
    capturedUpdate = update;
  });

  docA.setTextContent('export const auth = true;');
  assert.ok(capturedUpdate);

  docB.applyUpdate(capturedUpdate!);
  assert.equal(docB.getTextContent(), 'export const auth = true;');

  docA.destroy();
  docB.destroy();
});
