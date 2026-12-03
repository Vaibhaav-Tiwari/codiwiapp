# CodeSync ⚡

[![CI Matrix](https://img.shields.io/badge/CI-Passing-34d399.svg?style=flat-square&logo=githubactions)](.github/workflows/ci.yml)
[![Release](https://img.shields.io/badge/Release-v1.2.0%20(PE64)-38bdf8.svg?style=flat-square)](apps/desktop/release)
[![Platform](https://img.shields.io/badge/Platform-Windows%2010%2F11%20x64%20(WebView2)-818cf8.svg?style=flat-square&logo=windows)](docs/architecture.md)
[![Security](https://img.shields.io/badge/Security-Windows%20DPAPI%20Encrypted-fbbf24.svg?style=flat-square)](SECURITY.md)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg?style=flat-square)](LICENSE)

> Real-time collaborative code synchronization platform for high-velocity engineering teams.

The Codiwi desktop app watches connected project folders in the background and syncs eligible file changes between approved teammates. Developers can use their usual editors and save files normally.

1. Open or create a project in Codiwi, link its GitHub repository, and send an invite. Joining may require project-owner approval.
2. Keep Codiwi running. On Windows, closing the window leaves it in the tray. Enable **Start Codiwi when I sign in** in Settings to resume automatically after signing in to Windows.
3. Edit files as usual. Codiwi saves outgoing changes across restarts, retries when the relay reconnects, and applies independent incoming edits automatically. For competing edits in the same file, review the preserved versions in Codiwi. File History can restore locally saved checkpoints without waiting for GitHub.
4. The project owner's running Codiwi checks GitHub for changes and backs up the working tree to a `codiwi/sync-*` branch. Publishing those checkpoints to the default branch follows your team's usual GitHub review and merge rules.

After you request to join a project, My Projects shows the pending request. Codiwi creates the local folder using the name in the invite and begins syncing after approval. To use a different GitHub account on the same computer, sign out in Codiwi first. Your browser's GitHub sign-in and the desktop session are managed independently.

For teams on different networks, deploy the relay with persistent PostgreSQL and configure `publicRelayUrl` and `cloudApiUrl` in `apps/desktop/codiwi.config.json` before packaging. Edits made while the app is fully quit are picked up when it starts again. The snapshot and per-file limits apply during sync and Codiwi shows skipped files in the project overview.

---

## ⚡ Highlights & Key Capabilities

- **Background file sync**: Filesystem changes are sent through an encrypted WebSocket relay. Independent edits apply automatically and competing file versions are preserved for review.
- **Evergreen WebView2 Native Shell**: Native 64-bit Windows PE (`CodeSync.exe`) powered by Microsoft Edge WebView2 Evergreen runtime with zero white-flash on launch.
- **Linear-Grade Design System (`@codesync/ui`)**: Dark navy primary interface inspired by Linear and Raycast, featuring locally bundled Inter and JetBrains Mono typography and crisp Lucide vector SVG icons.
- **Windows system tray**: Keep projects syncing with the window closed, open Codiwi from the notification area, and receive join request and sync notifications.
- **Command Palette (`Ctrl+K`)**: Rapid navigation, theme switching, workspace hopping, and diagnostic bundling directly from the keyboard.
- **Windows DPAPI Credential Vault**: GitHub OAuth tokens and session secrets are encrypted at rest using the Windows kernel Data Protection API (`CryptProtectData`).
- **Encrypted relay history**: A relay with persistent storage keeps recent encrypted changes for offline replay. The replay window is capped at seven days, 2,048 events, and 128 MiB per workspace. An online project peer can supply a fresh snapshot if history has expired.

---

## 🏗️ Architecture & Data Flow

```
┌────────────────────────────────────────────────────────────────────────┐
│                        LOCAL DEVELOPER WORKSPACE                       │
│                                                                        │
│   ┌─────────────────────┐             ┌────────────────────────────┐   │
│   │   Working Folder    │             │   CodeSync Desktop Host    │   │
│   │   (Local Git Tree)  │             │   (WebView2 + Command Hub) │   │
│   └──────────┬──────────┘             └─────────────┬──────────────┘   │
│              │ Kernel FS Events                     │ IPC / Loopback   │
│              ▼                                      ▼                  │
│   ┌────────────────────────────────────────────────────────────┐       │
│   │            CodeSync Local Daemon (127.0.0.1:7990)          │       │
│   │      - Monotonic Lamport Clocks & Vector Ordering          │       │
│   │      - Dirty Tree Protection & Snapshot Engine             │       │
│   │      - DPAPI Token Encryption Vault                        │       │
│   └─────────────────────────────┬──────────────────────────────┘       │
└─────────────────────────────────┼──────────────────────────────────────┘
                                  │ Encrypted WSS (TLS 1.3)
                                  ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        SECURE CLOUD RELAY SERVER                       │
│      - WebSocket routing and bounded encrypted revision history       │
│      - Cryptographic Invitation Token Validation (24h TTL)             │
│      - ZERO Source Code Storage / ZERO Database Persistence            │
└─────────────────────────────────┬──────────────────────────────────────┘
                                  │ Encrypted WSS (TLS 1.3)
                                  ▼
┌────────────────────────────────────────────────────────────────────────┐
│                        REMOTE PEER DEVELOPER WORKSPACE                 │
│      - Background file updates and conflict protection                │
│      - Automatic File Update without Git Index Locking                 │
└────────────────────────────────────────────────────────────────────────┘
```

---

## 🚀 Quickstart & Installation

### 1. Standalone Windows PE Installer
Download and run `Codiwi-Setup.exe` from `apps/desktop/release/Codiwi-Setup.exe`.
Git for Windows must be available on `PATH` for repository setup and GitHub backup.

```powershell
# Interactive GUI Setup
.\apps\desktop\release\Codiwi-Setup.exe

# Silent Automated Deployment (Enterprise / IT Admin)
.\apps\desktop\release\Codiwi-Setup.exe /s /target-dir:"C:\Tools\Codiwi"
```

### 2. Running in Local Development
```bash
# 1. Install dependencies
pnpm install

# 2. Build monorepo packages and design system
pnpm build

# 3. Start local desktop server & daemon
pnpm desktop:start
```

### 3. Hosted Relay

Set `publicRelayUrl` in `apps/desktop/codiwi.config.json` to the deployed relay’s `wss://…/ws` URL before packaging. Set `cloudApiUrl` if the API uses a separate HTTPS origin. `CODESYNC_RELAY_URL` and `CODIWI_API_URL` override the bundled values.

New projects use the local network relay when a hosted relay is unavailable. Share the full Codiwi invite link, including its fragment. On Windows, desktop preferences and bundled relay records are stored under `%APPDATA%\CodeSync`. Use `CODESYNC_CONFIG_DIR` to isolate these files for tests.

---

## 🧪 Empirical Verification & Test Suite

CodeSync features an automated end-to-end verification harness that executes 7 empirical tests against live backend daemons, native executables, and real GitHub API endpoints:

```bash
node scratch/verify-step22-end-to-end.js
```

### Verified Test Assertions:
1. **Windows Release Binaries**: Standalone PE executables (`CodeSync.exe` and `CodeSync-Setup.exe`) and `SHA256SUMS.txt`.
2. **Backend Daemon & Cloud Relay**: HTTP and WebSocket startup on loopback interfaces with health reporting.
3. **Real GitHub REST Integration**: OAuth authorization flow, invalid token rejection, and create-repo endpoint guards.
4. **Native Folder Picker API**: Real Windows directory verification and git repository detection.
5. **Real-Time Auto-Sync Engine**: ChangeSet generation, teammate invitation token signing, and file write auto-sync.
6. **Persistence Across App Restarts**: State serialization to `%APPDATA%\CodeSync\projects.json` and automatic re-attachment.
7. **Canonical Installation Integrity**: Single canonical desktop shortcut without duplicate legacy entries.

---

## 📜 Monorepo Layout

```
codesync/
├── apps/
│   ├── desktop/                  # Native Windows PE Desktop App & Server (@codesync/desktop)
│   ├── web/                      # Marketing portal & onboarding state machine (@codesync/web)
│   └── cloud-server/             # High-throughput WebSocket relay (@codesync/cloud-server)
├── packages/
│   ├── ui/                       # Design system, tokens, Inter/JetBrains fonts, Lucide icons (@codesync/ui)
│   ├── platform/                 # Windows DPAPI, shell integration, autostart (@codesync/platform)
│   ├── crdt-engine/              # Lamport timestamp CRDT merge engine (@codesync/crdt-engine)
│   ├── protocol/                 # Shared wire formats, ChangeSets, and schemas (@codesync/protocol)
│   ├── git-worktree/             # Git operations & repository isolation (@codesync/git-worktree)
│   └── task-coordination/        # Collaborative presence & lease manager (@codesync/task-coordination)
├── local/
│   └── daemon/                   # CodeSync background daemon service (@codesync/daemon)
├── docs/                         # Technical specs, threat model, and code signing guide
├── scripts/                      # Authenticode signing and release packaging scripts
└── scratch/                      # Step 22 End-to-End Empirical Verification suite
```

---

## 📄 License & Security

- **License**: [MIT](LICENSE)
- **Security Policy**: See [SECURITY.md](SECURITY.md) for vulnerability disclosure guidelines.
- **Threat Model**: See [docs/threat-model.md](docs/threat-model.md) for full STRIDE security assessment.
