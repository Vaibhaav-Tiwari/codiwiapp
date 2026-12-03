# CodeSync Threat Model & Trust Architecture

This document provides a formal STRIDE threat model and trust boundary analysis for the CodeSync real-time collaborative development platform.

---

## 1. System Architecture & Trust Boundaries

CodeSync operates across four primary trust zones:

```
[ ZONE 1: Host User Workspace ]
  ├── Local Filesystem (Watched Project Tree)
  ├── Windows Credential Manager & DPAPI Vault
  └── CodeSync Native Shell (WebView2, Evergreen)
       │
       ▼ (Local IPC / Loopback HTTP: 127.0.0.1:7990)
[ ZONE 2: Local Daemon Process ]
  ├── Kernel IO Watcher (ReadDirectoryChangesW)
  ├── Lamport CRDT Arbiter
  └── Outbound TLS WebSocket Client
       │
       ▼ (Encrypted Public Transit: TLS 1.3 / WSS)
[ ZONE 3: Cloud Relay Cluster ]
  ├── Ephemeral In-Memory Message Routing Table
  ├── Teammate Invitation Token Validator
  └── Zero Disk / Zero Database Persistence of Payloads
       │
       ▼ (Encrypted Public Transit: TLS 1.3 / WSS)
[ ZONE 4: Remote Peer Daemons ]
  └── Sibling Developers Applying ChangeSets
```

---

## 2. Asset Inventory

| Asset | Sensitivity | Storage Location | Protection Mechanism |
| :--- | :--- | :--- | :--- |
| **Source Code Contents** | High (Confidential) | Local Client Disk only | Never written to cloud; strictly ephemeral relay |
| **GitHub OAuth Tokens** | High (Confidential) | `%APPDATA%\CodeSync\github-token.json` | Windows DPAPI CurrentUser encryption |
| **Teammate Invite Tokens** | Medium (Authorized access) | Local Memory & Relay Store | Cryptographically random 128-bit entropy, 24h TTL |
| **ChangeSet Payloads** | High (In-Flight) | Network Transit | TLS 1.3 WSS encryption, monotonic timestamp verification |
| **Diagnostics Logs** | Low (Internal) | User-triggered export | Redacted tokens, sanitized file paths |

---

## 3. STRIDE Threat Analysis

### 3.1. Spoofing Identity
* **Threat**: An adversary attempts to connect to a project synchronization session posing as an authorized teammate.
* **Mitigation**:
  * Project sessions require valid cryptographically signed invitation tokens with explicit project binding.
  * Tokens expire after 24 hours and can be revoked instantly from the host's desktop client.

### 3.2. Tampering with Data
* **Threat**: Malicious alteration of ChangeSets in transit to inject backdoors or malformed syntax into teammate repositories.
* **Mitigation**:
  * All communications traverse TLS 1.3 with certificate validation.
  * Every ChangeSet carries a Lamport timestamp and author identifier.
  * The local daemon validates path containment before applying any patch to the local disk.

### 3.3. Repudiation
* **Threat**: A collaborator denies having made a destructive modification.
* **Mitigation**:
  * ChangeSets record author metadata and timestamps.
  * Git commit attribution remains intact when committed to source control.

### 3.4. Information Disclosure
* **Threat**: Cloud relay compromise reveals company proprietary source code.
* **Mitigation**:
  * **Zero Retention Architecture**: The cloud server holds zero persistent disks for repository contents. Payloads are buffered in memory only during active delivery.
  * OAuth tokens are DPAPI-protected on Windows; compromising the disk file alone does not yield usable tokens.

### 3.5. Denial of Service (DoS)
* **Threat**: Massive change storm (e.g. `node_modules` or build directory changes) exhausts memory or floods peers.
* **Mitigation**:
  * Built-in `.codesyncignore` and gitignore filtering automatically ignores build output, package lock caches, and binary objects.
  * Kernel filesystem watchers debounce rapid file writes (100ms window) before computing ChangeSets.

### 3.6. Elevation of Privilege
* **Threat**: A crafted file path in a remote ChangeSet writes outside the project directory (Directory Traversal, e.g. `../../Windows/System32`).
* **Mitigation**:
  * `sanitizePath()` canonicalizes all paths.
  * Relative traversal segments (`..`) are strictly rejected.
  * Paths must resolve strictly within the declared root of the registered workspace.
