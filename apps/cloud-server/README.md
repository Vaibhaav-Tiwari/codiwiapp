# @codesync/cloud-server

Fastify & WebSocket Realtime Gateway Server for CodeSync.

## Overview

The Cloud Server acts as the realtime coordination hub:
- **WebSocket Gateway (`/ws`)**: Routes presence, task declarations, observed file changes, project context updates, and validation events.
- **Workspace Isolation**: Ensures events from Workspace A never leak to Workspace B.
- **In-Memory Presence Tracking**: Maintains live developer online statuses and tasks per workspace.
- **Protocol Error Handling**: Rejects malformed JSON payloads and unauthenticated workspace messages.

## Development Startup

```bash
# Start server in dev mode
pnpm --filter @codesync/cloud-server dev

# Build server
pnpm --filter @codesync/cloud-server build

# Run unit/integration tests
pnpm --filter @codesync/cloud-server test
```

## Security & Auth Model

Development mode uses generated connection session IDs. Production setup will integrate Auth0/GitHub OAuth JWT validation. Credentials, passwords, API keys, and session tokens are strictly excluded from all protocol payloads.
