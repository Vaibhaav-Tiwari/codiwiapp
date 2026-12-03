# @codesync/crdt-engine

Yjs-based Conflict-Free Replicated Data Type (CRDT) document synchronization engine for CodeSync.

## Features

- **Provider-Agnostic Abstraction**: Hides direct Yjs implementation details behind `CollaborationDocument` and `CRDTDocManager`.
- **Deterministic Document Identity**: Documents are uniquely scoped by `workspaceId:filePath` (`ws_123:src/auth.ts`).
- **State Convergence**: Supports generating and applying binary delta updates (`encodeStateAsUpdate`, `applyUpdate`).
- **Workspace Isolation**: Prevents document collisions across different team workspaces.

## Usage

```typescript
import { CRDTDocManager } from '@codesync/crdt-engine';

const manager = new CRDTDocManager();
const doc = manager.getOrCreateDocument('ws_123', 'src/auth.ts');

doc.setTextContent('export const version = 1;');
const update = doc.encodeStateAsUpdate();

// Apply update on peer document
peerDoc.applyUpdate(update);
```
