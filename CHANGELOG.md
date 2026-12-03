# Changelog

All notable changes to the CodeSync platform will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

---

## [1.2.0] - 2026-11-13

### Added
- **Evergreen WebView2 Engine**: Replaced legacy WebBrowser control with Microsoft Edge WebView2 runtime in native `CodeSync.exe` host, with dark-navy bootstrapper eliminating white-flash on application launch.
- **Linear-Grade Design System (`@codesync/ui`)**:
  - Full set of tokens for typography, dark/light scales, spacing, and micro-motion.
  - Bundled local Inter UI and JetBrains Mono fonts with zero external CDN dependencies.
  - Scalable Lucide vector SVG icon set replacing all emoji.
  - Command Palette (`Ctrl+K`) for rapid navigation and action execution.
- **Windows System Tray Hub (`NotifyIcon`)**:
  - Native background status icon with interactive context menu (Open, Force Sync Now, Exit).
  - Double-click restore and balloon notifications on sync trigger.
- **Conflict Resolution Canvas**:
  - Dedicated `Conflicts` tab displaying deterministic Lamport CRDT sequencing.
  - Dirty working-tree protection safeguards.
- **Enterprise Installer (`CodeSync-Setup.exe`)**:
  - Borderless dark card installer with multi-resolution squircle icon.
  - Custom directory selector with native Windows `FolderBrowserDialog`.
  - "Launch on Windows Startup" registry toggle (`HKCU\Software\Microsoft\Windows\CurrentVersion\Run`).
  - Clean uninstallation with Run key cleanup.
- **Authenticode Signing Pipeline**: Added `scripts/sign-release.ps1` with SHA256 checksum regeneration and documentation in `docs/code-signing.md`.
- **Windows Credential Manager DPAPI Vault**:
  - OAuth tokens and session secrets encrypted at rest via Windows kernel Data Protection API (`CryptProtectData`).
- **Observability & Diagnostics**:
  - Added "Export Diagnostics Bundle" button in Settings generating sanitized JSON diagnostics.
  - Structured JSON logging indicator.
- **Marketing Portal (`apps/web`)**:
  - Interactive hero with animated dual-pane live synchronization demo.
  - Subpages for `/download`, `/pricing`, `/security`, `/changelog`, `/docs`, and `/about`.

### Changed
- Refactored `apps/desktop` to eliminate deprecated APIs and ES5 constraints.
- Upgraded file activity stream with file-extension tags (`TS`, `JSON`, `PY`, `MD`) and diff badges (`+sync`).

---

## [1.1.0] - 2026-10-11

### Added
- Real GitHub OAuth 2.0 flow with authorized repository discovery and creation.
- Native Windows directory picker dialog via shell IPC.
- Teammate invitation link generation with 24-hour cryptographic security token.

---

## [1.0.0] - 2026-10-06

### Added
- Initial release of CodeSync monorepo, CRDT engine, local daemon, and cloud relay.
