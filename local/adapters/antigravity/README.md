# @codesync/adapter-antigravity

Google Antigravity Integration Adapter for CodeSync.

## Overview

`@codesync/adapter-antigravity` represents a Google Antigravity development environment within the CodeSync multi-agent collaboration platform.

## 🔒 Security & Privacy Boundary

> [!CAUTION]
> **Zero-Credential Guarantee**: CodeSync does NOT require, request, store, transmit, or inspect:
> - Google or Antigravity passwords
> - Session cookies or OAuth refresh tokens
> - Private API keys
> - Undocumented, internal, or private Antigravity APIs
> - Hidden LLM prompts, chain-of-thought traces, or model reasoning states
> 
> Each developer authenticates and runs Google Antigravity locally using their own account. CodeSync operates strictly as the external coordination, presence, and collaboration layer around the environment.

## Architecture & Bridge Abstraction

```text
Google Antigravity Environment (Local Host)
        │
        ▼
AntigravityBridge (LocalAntigravityBridge)
        │
        ▼
AntigravityAdapter (CodingEnvironmentAdapter)
        │
        ▼
CodeSync Local Daemon (localhost:7990)
        │
        ├─► Filesystem Watcher (Observed Changes)
        └─► DaemonWsClient (Single Realtime Transport)
```

### Bridge Abstraction (`AntigravityBridge`)
To decouple CodeSync from provider internals, all local environment interactions pass through `AntigravityBridge`:
- `detect()`: Checks for local Antigravity workspace paths (e.g. `.gemini` workspace directory).
- `getCapabilities()`: Reports truthful, observable capabilities.
- `getEnvironmentInfo()`: Returns safe metadata (`providerId: "antigravity"`).
- `getWorkspacePath()`: Returns the local active workspace root.

## Capability Matrix

| Capability | Status | Notes |
| :--- | :--- | :--- |
| `canDetectProjectPath` | ✅ **Supported** | Via local workspace directory inspection |
| `canDeclareTask` | ✅ **Supported** | Accepts estimated `intendedFiles` or `"unknown"` |
| `canObserveFileActivity` | ✅ **Supported** | Provided authoritatively by Daemon FS Watcher |
| `canReceiveProjectContext` | ✅ **Supported** | Consumes workspace project context feeds |
| `canReceiveCollisionWarnings` | ✅ **Supported** | Displays file overlap alerts |
| `canReportTaskStatus` | ✅ **Supported** | Tracks task lifecycle (`declared`, `active`, `completed`) |
| `canDetectIntent` | ✅ **Supported** | Estimated intended files or fallback to `"unknown"` |
| **Private Log Scraping** | ❌ **UNSUPPORTED / FORBIDDEN** | CodeSync does not parse hidden log files |
| **Credentials Handling** | ❌ **UNSUPPORTED / FORBIDDEN** | Credentials never enter CodeSync |

## Daemon & Transport Integration

- **Single Realtime Connection**: The Antigravity adapter does NOT create a separate WebSocket connection. It registers with `@codesync/daemon`'s `AdapterRegistry` and leverages the daemon's single `DaemonWsClient` transport.
- **Authoritative Disk Deltas**: File changes are detected by the daemon's filesystem watcher (`ObservedFileChange`), ensuring actual disk edits are authoritative over initial task intentions.

## Limitations & Future Integration Notes

Direct internal Antigravity event bridges can be added in future steps by implementing `AntigravityBridge` without modifying CodeSync core.
