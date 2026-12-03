# CodeSync Architecture & Systems Design

## Overview & Vision

**CodeSync** connects heterogeneous AI coding environments (Google Antigravity, OpenAI Codex, Cursor, Claude Code, VS Code / Copilot) into a single, coordinated, multiplayer software development workspace.

It gives multiple developers and heterogeneous AI coding agents a shared understanding of the software project so they can coordinate their work instead of coding in isolation.

---

## 🔒 Security & Privacy Boundary

> [!CAUTION]
> **Strict Zero-Credential Guarantee**: CodeSync does not require or handle Antigravity credentials, Google passwords, Cursor credentials, Codex tokens, session cookies, private API keys, or private provider APIs.
> 
> Each developer continues using their own local AI coding environment and local subscription/account. CodeSync operates strictly as the external collaboration, presence, conflict prevention, and orchestration layer around the coding environments.

---

## 1. Provider Adapter Architecture (`@codesync/adapter-sdk`)

Every AI coding environment connects via a provider-agnostic adapter (`CodingEnvironmentAdapter`):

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
        │
        ▼
Cloud WebSocket Gateway (ws://127.0.0.1:8080/ws)
```

- **Single Realtime Connection**: Provider adapters do NOT create independent WebSocket connections. They register with `@codesync/daemon`'s `AdapterRegistry` and use the daemon's single `DaemonWsClient` connection.
- **Bridge Abstraction (`AntigravityBridge`)**: Decouples provider-specific environment detection, workspace paths, and capability checks from the CodeSync core.

---

## 2. Local Daemon Architecture (`@codesync/daemon`)

The CodeSync Local Daemon runs quietly on each developer's workstation:
- **Local HTTP API (`http://127.0.0.1:7990`)**: Listens strictly on loopback interface (`127.0.0.1`), exposing `/health`, `/info`, `/pairing/status`, `/pairing/claim`, `/projects/detect`, `/project/select`, and `/workspace` endpoints.
- **Workspace Registration**: Manages the active workspace directory, ensuring path security boundaries prevent path traversal outside the project root.
- **Authoritative Filesystem Observation**: Uses `chokidar` to monitor local disk edits, normalizing events into `ObservedFileChange` structures.
- **`.codesyncignore` Support**: Filters out build artifacts, dependencies (`node_modules`), logs, and secrets (`.env*`).
- **Adapter Extension Point**: Provides `registerAdapter(adapter)` to hook in provider-agnostic `CodingEnvironmentAdapter` instances (`AntigravityAdapter`, `CursorAdapter`, etc.).

---

## 3. Realtime WebSocket Transport & Cloud Server (`@codesync/cloud-server`)

The CodeSync Cloud Server provides the realtime WebSocket Gateway (`ws://127.0.0.1:8080/ws`):
- **Workspace Isolation**: Events are strictly scoped per `workspaceId` using in-memory connection registries (`Map<workspaceId, Set<ConnectionSession>>`). Events from Workspace A never leak to Workspace B.
- **Presence Lifecycle**: Tracks developer online presence (`DeveloperPresence`) in memory. Automatically generates `presence:leave` when a client disconnects.
- **Handshake Protocol**: Handshake via `connection:hello` $\rightarrow$ `connection:ack`.
- **Event Routing**: Routes `connection:*`, `presence:*`, `task:*`, `file:*`, `context:*`, and `validation:*` events.

---

## 4. Yjs CRDT Synchronization Engine (`@codesync/crdt-engine`)

- **Provider-Agnostic Abstraction**: Hides direct Yjs `Y.Doc` and `Y.Text` details behind `CollaborationDocument` and `CRDTDocManager`.
- **Deterministic Document Identity**: Documents are uniquely identified by `workspaceId:filePath` (e.g. `ws_123:src/auth.ts`).
- **State Convergence**: Supports generating and applying binary delta updates (`encodeStateAsUpdate`, `applyUpdate`).
- **Networking Separation**: Keeps CRDT document state separate from WebSocket transport logic.

---

## 5. Intent vs. Observed File Tracking

CodeSync maintains a strict architectural distinction:
- **INTENT (`intendedFiles: string[] | "unknown"`)**: Estimated target files declared at task start. Adapters fallback to `"unknown"` when predictions are unavailable.
- **OBSERVED (`ObservedFileChange`)**: Authoritative file system modifications captured by `codesync-daemon`'s local FS watcher on the developer's machine.

---

## 6. Realtime Collaboration vs. Git Boundary

| Domain | Realtime Layer (`@codesync/protocol`) | Git Version Control Layer (`@codesync/git-worktree`) |
| :--- | :--- | :--- |
| **Mechanism** | WebSockets & Yjs CRDT | Git CLI & `.codesync/worktrees/` |
| **Purpose** | Live presence, character deltas, activity events | Durable history, branch snapshots, worktree isolation |
| **Frequency** | Sub-second streaming | Per task completion or manual save |
| **Rule** | **Zero Git operations (`git pull`/`git push`) for live typing** | Isolated branch merging and visual 3-way conflict resolution |

---

## 7. User Onboarding, Workspace Connection & Secure Agent Pairing Lifecycle

### Canonical Onboarding Journey

```text
User → Web App → Create Workspace → Connect Computer → Local Daemon (Pairing Claim) → Project Selection → Adapter Detection → Realtime Workspace
```

1. **Workspace Creation**: The user creates or joins a workspace via the Web UI (`@codesync/web`).
2. **Secure Agent Pairing**:
   - The cloud server generates a **short-lived, single-use, workspace-scoped pairing token** (`pair_tok_...`).
   - The browser automatically pings the local daemon on `http://127.0.0.1:7990/pairing/claim` with the pairing token.
   - The local daemon exchanges the pairing token with the cloud server via `POST /api/pairing/exchange`, associating the machine ID with the workspace.
   - The pairing token automatically expires after 5 minutes and is invalidated upon use.
   - **Zero credentials**: CodeSync never requests, stores, or transmits passwords, session cookies, OAuth tokens, or API keys.
3. **Project Selection Abstraction**:
   - The local daemon acts as a secure boundary for filesystem interactions (`/projects/detect`, `/project/select`).
   - The cloud server receives only high-level project metadata (`projectName`, `gitDetected`, `environmentsDetected`).
4. **Environment Detection**:
   - The local daemon inspects active adapters via `AdapterRegistry` (e.g. `AntigravityAdapter`).
   - Detected environments (Google Antigravity, Cursor, Codex, Claude Code, VS Code) appear in the UI without requiring account credentials.
5. **Realtime Status & Offline UX**:
   - Simple status badges in the UI: CodeSync 🟢 Live / 🟡 Offline, Computer 🟢 Connected, Project 🟢 Connected, Realtime 🟢 Connected, Antigravity 🟢 Detected.
   - Offline handling: Local changes remain safe on disk; `DaemonWsClient` automatically buffers changes in a 100-item queue and reconnects with exponential backoff when network connectivity returns.

---

## 8. Smart File Leases & Multi-Agent Collision Prevention (Step 7)

CodeSync prevents multi-agent code collisions through workspace-scoped **Soft File Leases**:
- **Non-Blocking Soft Leases**: When an AI agent or developer begins editing a file, CodeSync acquires a soft file lease (`FileLease`). Soft leases inform other agents without hard locking the local filesystem.
- **Lease Lifecycle & Heartbeat**: Leases default to a 5-minute TTL. Active agents emit periodic `file:lease:heartbeat` events to extend expiration. Expired leases automatically release.
- **Path Normalization**: Absolute filesystem paths are normalized to relative project paths before lease operations to ensure cross-platform compatibility (Windows backslashes vs POSIX forward slashes).
- **Workspace Isolation**: Lease registry is strictly scoped per `workspaceId`. Leases in Workspace A do not interfere with Workspace B.

---

## 9. Activity Feed, Visual Conflict Warnings & Project Context Engine (Step 8)

### Activity Feed (`ActivityService`)
- **Workspace-Scoped In-Memory Retention**: Maintains up to 200 recent normalized activity items (`ActivityItem`) per workspace on the Cloud Server.
- **Realtime Broadcasts**: Emits `activity:new` WebSocket events to all workspace clients whenever significant actions occur (presence join, lease acquisition, collision, file change, task start/completion).
- **Heartbeat Exclusions**: `file:lease:heartbeat` events are pass-through lease renewals only and are **strictly excluded** from the activity feed to prevent feed spam.
- **Text & Privacy Sanitization**: Automatically redacts bearer tokens, authorization headers, cookies, passwords, and HTML script tags from activity messages.

### 3-Level Visual Conflict Warnings
- **Level 1 (Awareness)**: Displayed when multiple participants are online working in distinct files.
- **Level 2 (Potential Collision Risk)**: Displayed when active soft file leases or overlapping file changes occur in nearby project files.
- **Level 3 (Active Collision Alert)**: Triggered when multiple AI agents or developers attempt to edit the exact same file path concurrently.

### Project Context Engine (`@codesync/project-context`)
- **Deterministic State Aggregation**: Aggregates presence (`connectedAgents`), active tasks (`activeTasks`), soft locks (`activeFileLeases`), observed filesystem edits (`recentFileChanges`), and detected environments (`detectedEnvironments`) into a unified snapshot (`ProjectContextSnapshot`).
- **REST & UI Integration**: Accessible via `GET /api/workspaces/:workspaceId/context` and rendered in the `@codesync/web` dashboard alongside activity feed filtering (`All`, `Files`, `Tasks`, `Agents`, `Conflicts`).

---

## 10. Dependency Drift Detection & Context-Aware Warnings (Step 9)

### Architecture & Safety Philosophy

```text
Filesystem Watcher
        │ (package.json / pnpm-lock.yaml / package-lock.json / yarn.lock / bun.lock)
        ▼
DependencyAnalyzerService (Local Daemon)
        │ (Coalesced 1.5s Debounce, Manifest Diffing & Lockfile Hashing)
        ▼
dependency:changed Event
        │ (WebSocket Transport)
        ▼
 ┌───────────────┬───────────────────────┬────────────────────────┐
 ↓               ↓                       ↓                        ↓
Activity Feed   Project Context Engine  Visual Warnings UI    User Acknowledge
```

- **Strict Zero-Execution Safety Guarantee**: CodeSync **NEVER** automatically executes `npm install`, `pnpm install`, `yarn install`, `bun install`, or arbitrary shell commands upon detecting dependency drift. Detection, analysis, and notification are strictly separated from local environment modifications.
- **Supported Package Managers**: Automatically detects `npm`, `pnpm`, `yarn`, and `bun` based on project lockfiles (`package-lock.json`, `pnpm-lock.yaml`, `yarn.lock`, `bun.lock`/`bun.lockb`) or manifest `"packageManager"` metadata. Falls back to `"unknown"` without guessing.
- **Manifest Diffing & Lockfile Hashing**:
  - `package.json`: Parsed safely across `dependencies`, `devDependencies`, `peerDependencies`, and `optionalDependencies`. Detects added, removed, and version-updated packages.
  - Lockfiles: Hashes lockfile contents. If `package.json` remains identical but the lockfile changes, CodeSync reports `"Dependency resolution changed"`.
  - Package Manager Change: Detects transitions between lockfile types (e.g. `pnpm` $\rightarrow$ `yarn`).
- **Coalescing & Debouncing**: Edits to `package.json` and lockfiles occurring within 1.5 seconds are coalesced into a single logical `dependency:changed` event.
- **Baseline Initialization & Reconnect**: On project startup or daemon reconnect, CodeSync initializes a baseline without generating false "dependency changed" events.
- **Project Context & Activity Feed Integration**: Updates `ProjectContextSnapshot.dependencyState` and records activity items in the feed.
- **Visual Warning & User Acknowledgement**: Displays a `DEPENDENCY STATUS` dashboard banner with recommended local terminal commands (e.g. `pnpm install`) and an `[Acknowledge]` button allowing users to clear drift warnings.

---

## 11. Git Worktree Isolation & Task Snapshots Architecture (Step 10)

### Architecture & Non-Destructive Safety Guarantees

```text
Developer Task
      │
      ▼
CodeSync Daemon (`@codesync/daemon`)
      │
      ▼
Git Worktree Service (`@codesync/git-worktree`)
      │
      ├─► Safe Command Execution (`execFile('git', args)`)
      ├─► Worktree Creation (`.codesync/worktrees/<worktree-id>/`)
      ├─► Task Snapshot Recording (`TaskSnapshot`)
      └─► Dirty Status Check (`CLEAN` / `DIRTY` / `MISSING`)
      │
      ▼
Lease & Collision Classifier
      │
      ├─► Same File & Same Worktree ──► Level 3 (HARD_COLLISION)
      └─► Same File & Different Worktree ──► Level 2 (ISOLATED_WORKTREE)
      │
      ▼
Realtime Broadcast & Web Dashboard
```

- **Non-Destructive Safety Guarantee**: CodeSync **NEVER** resets (`git reset --hard`), checks out (`git checkout`), cleans (`git clean -df`), or manipulates the developer's main working tree. Main repo files remain completely safe and untouched.
- **Predictable Storage Location**: All CodeSync-managed worktrees are created in `.codesync/worktrees/<worktree-id>/` within the project root.
- **Secure Process Execution**: Uses `execFile('git', args)` with explicit string arrays. Zero shell interpolation (`exec("git " + input)`), preventing shell command injection vulnerabilities. Input validation strictly sanitizes `worktreeId` and `branchName` to disallow path traversal (`..`, `/`, `\`).
- **Task Snapshots (`TaskSnapshot`)**: Records `taskId`, `worktreeId`, `baseRevision` (Git SHA), `branchName`, `createdAt`, and `initialStatus`.
- **Worktree-Isolated Soft File Leases**:
  - `FileLease` is extended with optional `worktreeId`.
  - Collision classification matrix:
    - **HARD_COLLISION**: Same file leased concurrently in the same worktree or main working directory (Level 3 Warning).
    - **ISOLATED_WORKTREE**: Same file edited concurrently across separate worktrees (Level 2 Warning: "🟡 Potential merge conflict later — isolated in worktree").
- **Realtime Events & Dashboard**: Emits `worktree:created`, `worktree:updated`, `worktree:status`, and `worktree:removed` events to Cloud Server and Activity Feed, rendered in the `GIT WORKTREES & TASK SNAPSHOT ISOLATION` dashboard card.
- **Strict Scope Boundaries**: Does NOT include automatic 3-way merge engines, auto-push/auto-pull, or automatic dependency installations.

---

## 12. Validation Pipeline & Task Completion Verification Architecture (Step 11)

### Architecture & Worktree Execution Flow

```text
Task Worktree (.codesync/worktrees/<worktree-id>/)
      │
      ▼
Validation Pipeline Service (`ValidationPipelineService`)
      │
      ├─► 1. GIT_STATUS (Verifies worktree presence, HEAD SHA, branch, clean/dirty state)
      ├─► 2. GIT_DIFF (Bounded summary of modified/added/deleted files, insertions, deletions)
      ├─► 3. Script & Package Manager Discovery (Detects package.json scripts & pnpm/npm/yarn/bun)
      ├─► 4. TYPECHECK (Executes package.json script typecheck / type-check via safe execFile)
      ├─► 5. BUILD (Executes package.json script build via safe execFile)
      ├─► 6. TEST (Executes package.json script test via safe execFile)
      └─► 7. LINT (Executes package.json script lint via safe execFile)
      │
      ▼
Output Bounding & Secret Sanitization (Max 4000 chars, redacts tokens/keys/passwords)
      │
      ▼
Validation Policy & Task State Integration
      │
      ├─► All Required Checks Passed ──► Task Status: READY_FOR_REVIEW
      └─► Checks Failed / Error ──────► Task Status: VALIDATION_FAILED
      │
      ▼
Realtime Transport, Activity Feed & Web Dashboard
```

- **Isolated Execution Boundary**: Validation checks run with `cwd = .codesync/worktrees/<worktree-id>/`. They **NEVER** run against or alter the user's main working tree.
- **Script & Package Manager Discovery**: Reuses Step 9 dependency detection (`DependencyAnalyzerService`) to identify `pnpm`, `npm`, `yarn`, or `bun`. Only scripts explicitly declared in `package.json` (`typecheck`, `type-check`, `build`, `test`, `lint`) are executed. If a script is unconfigured, the check is marked `SKIPPED`.
- **Safe Command Execution**: Commands use safe argument arrays (`execFileAsync(pkgManager, ['run', scriptName])`). Zero arbitrary shell strings or user-supplied command execution.
- **Output Bounding & Secret Sanitization**: Retains bounded stdout/stderr (max 4000 chars) and automatically redacts bearer tokens, AWS keys, API keys, passwords, and authorization headers.
- **Fail-Fast Support & Timeout Protection**: Individual check timeouts (e.g. 180s) terminate hanging processes safely. Supports `failFast: true` to stop after the first failed check.
- **Strict Verification Guarantee**: Never claims `PASSED` or `READY_FOR_REVIEW` unless all required validation checks actually ran and succeeded.
- **Concurrency Protection**: Prevents duplicate concurrent validation runs for the same worktree (`VALIDATION_ALREADY_RUNNING`).
- **Realtime Events & Dashboard**: Emits `validation:started`, `validation:check:started`, `validation:check:completed`, and `validation:completed` events, logging activity items and updating `ProjectContextSnapshot.latestValidation`.

---

## 13. Conflict Analysis & Merge Readiness Architecture (Step 12)

### Architecture & Read-Only Analysis Flow

```text
Task Worktree (.codesync/worktrees/<worktree-id>/)
      │
      ▼
Conflict Analysis Service (`ConflictAnalysisService`)
      │
      ├─► 1. Base vs Target Branch Verification (git merge-base, git rev-parse targetBranch)
      ├─► 2. Read-Only In-Memory Merge Tree (git merge-tree --write-tree base target worktree)
      ├─► 3. Task Revision Diff Analysis (git diff --name-status / --numstat base worktree)
      ├─► 4. Stale Base Detection (Compare base SHA vs target branch HEAD SHA)
      ├─► 5. Classification & Finding Extraction
      │     ├─► Content Conflict (git merge-tree conflict markers)
      │     ├─► File Overlap (Modified in both task worktree and target branch)
      │     ├─► Delete/Modify & Rename Conflicts
      │     ├─► Dependency Drift / Lockfile Conflicts
      │     └─► API Contract / Export Structural Risks
      ├─► 6. Validation Freshness Verification (Compare latest validation run against worktree HEAD)
      └─► 7. Merge Readiness Decision Engine
            ├─► merge_ready (No blocking conflicts, validation passed and fresh, base up-to-date)
            ├─► review_required (Minor overlap or warning findings, review recommended)
            ├─► conflict_blocked (Direct content or structural git conflicts detected)
            ├─► validation_blocked (Validation missing, failed, or stale relative to worktree HEAD)
            └─► stale_reanalysis_required (Target branch moved forward; re-analysis required)
      │
      ▼
Realtime Transport, Activity Feed & Web Dashboard
```

- **Non-Destructive Read-Only Guarantee**: CodeSync **NEVER** executes `git merge`, `git rebase`, `git reset`, `git checkout`, `git clean`, `git stash`, `git pull`, or `git push`. Zero branch mutation, zero working tree writes, and zero remote pushes. Main working tree and task worktrees remain completely untouched during conflict analysis.
- **Read-Only In-Memory Conflict Detection (`git merge-tree`)**: Uses Modern Git `git merge-tree --write-tree` (Git 2.38+) or fallback `--trivial` to evaluate mergeability in memory without modifying index or working directory.
- **Conflict Finding Classifications**:
  - `file_overlap`: File modified in both task worktree and target branch.
  - `content_conflict`: Direct conflict markers/hunks reported by Git merge-tree.
  - `delete_modify`: File deleted in target/worktree but modified in worktree/target.
  - `rename_conflict`: File renamed or path conflict.
  - `dependency_conflict`: `package.json`, `pnpm-lock.yaml`, `package-lock.json`, or `yarn.lock` modified concurrently.
  - `api_contract_risk`: Changes to export declarations or public interfaces in shared contract files.
  - `stale_base`: Target branch has advanced past the task's base revision.
- **Validation Freshness Integration**: Integrates directly with Step 11 Validation Pipeline. Requires that validation has PASSED and that `validation.worktreeRevision` matches current worktree HEAD SHA. If worktree has new unvalidated commits, readiness is downgraded to `validation_blocked`.
- **Determinism & Concurrency Safety**: Uses single-flight per-worktree locking to prevent race conditions during analysis.
- **REST Endpoints & Cloud Routing**:
  - `POST /worktrees/:id/conflict-analysis`: Trigger conflict analysis for a worktree.
  - `GET /worktrees/:id/conflict-analysis`: Retrieve latest analysis for a worktree.
  - `GET /workspaces/:workspaceId/conflict-analyses`: Retrieve all analyses in workspace context.
- **Activity Feed & Dashboard Integration**: Broadcasts `conflict_analysis:started`, `conflict_analysis:completed`, and `conflict_analysis:updated` events, populating `ProjectContextSnapshot.latestConflictAnalysis` and rendering the `MERGE READINESS & CONFLICT ANALYSIS` web dashboard card.

---

## 14. CodeSync Desktop Architecture (Step 13)

### Overview & Control Center Model

CodeSync Desktop is a lightweight local bridge between the developer's computer, local Git repositories, filesystem, and AI coding environments. It operates alongside CodeSync Web (the control center) and CodeSync Cloud (the realtime event router).

```text
                    CodeSync Platform
                            │
               ┌────────────┴────────────┐
               │                         │
          Web Application        Desktop Application (`apps/desktop`)
       (Control Center UI)               │
               │                   Local Agent (`@codesync/daemon`)
               │                         │
               └────────────┬────────────┘
                            │
                     CodeSync Cloud
                            │
                     Git / GitHub / GitLab
```

> **Core Principle**: CodeSync Desktop is a lightweight local bridge between the developer's computer and CodeSync Cloud. It does NOT replace Git or the user's AI coding environment (Antigravity, Cursor, Codex, Claude Code, VS Code).

### Component Architecture & IPC

```text
Desktop UI (HTML/CSS Status Card on http://127.0.0.1:7995)
      │
      ├─► Desktop IPC & Server (`DesktopServer`)
      │     │
      │     ├─► Desktop Status Manager (`DesktopStatusManager`)
      │     ├─► Desktop Pairing Service (`DesktopPairingService`)
      │     └─► Project Authorization Service (`ProjectAuthorizationService`)
      │
      ▼
Platform Abstraction Layer (`@codesync/platform`)
      │
      ├─► Windows Adapter (`WindowsPlatformAdapter` -> Registry/AppData/PowerShell)
      └─► macOS Adapter (`MacOSPlatformAdapter` -> ~/Library/LaunchAgents/osascript)
      │
      ▼
Local Agent Engine (`@codesync/daemon`)
      │
      ├─► Filesystem Watcher (`WatcherService`)
      ├─► Git Worktrees (`GitWorktreeService`)
      ├─► Validation Pipeline (`ValidationPipelineService`)
      ├─► Conflict Analysis (`ConflictAnalysisService`)
      └─► Realtime WebSocket Client (`DaemonWsClient`) ──► CodeSync Cloud
```

### Key Subsystems & Design Choices

1. **Shared Platform Abstraction (`@codesync/platform`)**:
   - Centralized OS-specific logic behind `IPlatformAdapter` interface.
   - Prevents scattered `if (process.platform === 'win32')` checks across codebase.
   - Handles Windows AppData/Registry and macOS ~/Library/LaunchAgents autostart configuration.
   - Provides safe cross-platform path sanitization (`sanitizePath`).

2. **Daemon Reuse & Background Agent**:
   - Reuses the existing `@codesync/daemon` engine without duplicating Git, worktree, validation, or filesystem logic.
   - Managed by `DaemonManagerService` with health monitoring and automatic recovery.

3. **Single-Use Device Authorization / Pairing**:
   - Desktop application uses the same CodeSync account as the Web App via device authorization flow.
   - Zero raw passwords, OAuth cookies, or AI provider keys stored locally.
   - Scoped session records `computerId` (`comp_...`), `computerName`, `platform`, `userId`, `workspaceId`.

4. **Project & Repository Authorization Boundary**:
   - Enforces server-side authorization: user must be an authorized member of the project before connecting a local Git repository (`403 ACCESS_DENIED`).
   - Validates folder existence, readability, and Git repository structure.
   - Safely extracts Git root, branch name, HEAD SHA, and remote URL with credential redaction (`https://[REDACTED]@github.com`). Zero source code uploaded.

5. **Low-Resource & Event-Driven Design**:
   - Extremely low RAM/CPU footprint (~30MB RAM, <0.5% CPU when idle).
   - Event-driven filesystem watching with debouncing; zero aggressive polling loops or continuous full-repo scans.

6. **Offline Capability & Realtime Reconnection**:
   - Operates cleanly when offline (`● Offline`). Local Git, Antigravity, and editing continue without interruption.
   - Reconnects automatically to CodeSync Cloud when internet connectivity returns.

7. **Security Model**:
   - Localhost-only HTTP IPC (`127.0.0.1:7995`).
   - Strict command validation; zero arbitrary shell command execution from Cloud or local API.
   - Credential sanitization on all output streams.

---

## 15. Step 15 — Desktop Packaging & Release System

CodeSync Desktop provides production-ready cross-platform packaging and release foundations for Windows (`CodeSync-Setup.exe`) and macOS (`CodeSync.dmg`).

### 15.1 Application Identity & Packaging Targets

| Platform | Application Identity | Package Target | Binary Artifact | User Data Location |
| :--- | :--- | :--- | :--- | :--- |
| **Windows** | `com.codesync.desktop` | Standard NSIS Installer | `CodeSync-Setup.exe` | `%APPDATA%\CodeSync` |
| **macOS** | `com.codesync.desktop` | DMG Package (`.app` bundle) | `CodeSync.dmg` | `~/Library/Application Support/CodeSync` |

### 15.2 Single Codebase Architecture
The packaging foundation relies on a single codebase in `apps/desktop` and `packages/platform`:

```text
Shared Desktop Application (`apps/desktop`)
                │
                ├── WindowsPlatformAdapter (%APPDATA%\CodeSync, Registry Autostart)
                └── MacOSPlatformAdapter (~/Library/Application Support, LaunchAgents)
```

### 15.3 Build & Packaging Commands
- **Development**: `pnpm desktop:dev` (runs watch compiler)
- **Production Build**: `pnpm desktop:build` (compiles TypeScript to `dist/`)
- **Packaging**: `pnpm desktop:package` (generates `CodeSync-Setup.exe`, `CodeSync.dmg`, and `SHA256SUMS.txt`)
- **Platform Specific**: `pnpm desktop:package:win` / `pnpm desktop:package:mac`

### 15.4 Code Signing Architecture & Security
- **Development**: Builds unsigned binaries cleanly for local testing and development without requiring certificates.
- **Production Signing Secrets**: Configurable via standard environment variables:
  - `WINDOWS_SIGNING_CERT`, `WINDOWS_SIGNING_PASSWORD`
  - `MACOS_SIGNING_IDENTITY`, `MACOS_NOTARIZATION_APPLE_ID`, `MACOS_NOTARIZATION_PASSWORD`, `MACOS_TEAM_ID`
- **Zero Credentials Guarantee**: Neither installers nor release scripts store, log, or accept raw passwords, OAuth cookies, or AI provider keys.

### 15.5 CI Release Workflow (`.github/workflows/desktop-release.yml`)
Automated release workflow triggered via `workflow_dispatch`:
1. Checkout repository & setup Node 22 + pnpm
2. Monorepo Build (`pnpm build`)
3. Monorepo Typecheck (`pnpm typecheck`)
4. Test Suite Execution (`pnpm test`)
5. Desktop Packaging (`pnpm desktop:package`)
6. Checksum Generation (`SHA256SUMS.txt`)
7. Upload release artifacts (`CodeSync-Setup.exe`, `CodeSync.dmg`)

### 15.6 Known Release Boundaries & Limitations
> [!NOTE]
> - **Code Signing**: Production certificates must be passed via environment variables; local builds remain unsigned.
> - **Stores**: App Store and Microsoft Store distribution pipelines are not included in this phase.
> - **Auto-Update**: Background silent auto-updates are planned for future versions; user data across version upgrades (`0.1.0` -> `0.2.0`) is preserved.





