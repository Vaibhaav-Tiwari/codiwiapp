# @codesync/daemon

The **CodeSync Local Daemon** runs on the developer's workstation as the local bridge between the local filesystem, local provider adapters, and the CodeSync collaboration network.

## Purpose

- Hosts the local HTTP API on `http://127.0.0.1:7990` for local tool integrations.
- Monitors local filesystem deltas authoritatively via `chokidar`.
- Normalizes raw file events into project-relative `ObservedFileChange` protocol structures.
- Respects `.codesyncignore` pattern exclusions.
- Enforces strict path security boundaries preventing traversal outside the registered project root.

## Development Startup

```bash
# Run daemon in development mode
pnpm --filter @codesync/daemon dev

# Build daemon binary
pnpm --filter @codesync/daemon build

# Run unit and integration tests
pnpm --filter @codesync/daemon test
```

## API Endpoints (`http://127.0.0.1:7990`)

- `GET /health`: Returns `{ "status": "ok" }`.
- `GET /info`: Returns daemon version, protocol version, and active provider adapters.
- `GET /workspace`: Returns active workspace metadata.
- `POST /workspace`: Registers a workspace path (`{ "projectPath": "/path/to/project" }`).
- `DELETE /workspace`: Clears the active workspace and stops file watching.

## Security Boundary

- Binds **strictly to loopback (`127.0.0.1`)**. Never exposes public interfaces (`0.0.0.0`).
- Path checks enforce that watched files reside strictly within the registered workspace root.
- Never reads, logs, or transmits provider API keys, session tokens, passwords, or raw LLM prompts.
