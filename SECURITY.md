# CodeSync Security Policy

## 1. Security Philosophy

CodeSync is built from the ground up for high-velocity software engineering teams who require real-time synchronization without compromising the confidentiality, integrity, or availability of their proprietary codebases.

Our fundamental design principle is **Zero Source Code Cloud Retention**:
- The CodeSync Cloud Relay functions strictly as an ephemeral, in-memory forwarder for encrypted binary ChangeSets.
- Proprietary source trees, commit histories, and file contents are **never** stored on disk or persistent databases in the cloud.
- ChangeSets are cryptographically arbitrated on client machines using Conflict-free Replicated Data Types (CRDTs) with monotonic Lamport timestamps.

---

## 2. Supported Versions

| Version | Supported          | Security Maintenance Level |
| ------- | ------------------ | -------------------------- |
| 1.2.x   | :white_check_mark: | Active (Current Release)   |
| 1.1.x   | :white_check_mark: | Critical patches only      |
| < 1.1.0 | :x:                | End of Life (EOL)          |

---

## 3. Reporting a Vulnerability

We treat all security vulnerability reports with the highest priority and appreciate responsible disclosure from researchers and developers.

### Where to Report
If you discover a potential security vulnerability in CodeSync, please report it via email to:

**`security@codesync.dev`**

*Please do NOT create public GitHub issues or public discussions for undisclosed security vulnerabilities.*

### What to Include
To help us triage and resolve your report quickly, please include:
1. **Description**: A clear summary of the issue and potential impact.
2. **Affected Components**: Desktop App, Local Daemon, Cloud Relay Server, or Protocol Engine.
3. **Reproduction Steps**: Step-by-step instructions or minimal proof-of-concept (PoC).
4. **Environment**: Operating System version (e.g. Windows 11 x64, Windows 10 x64), Node.js version, and CodeSync release version.

### Response Timeframes
* **Initial Acknowledgment**: Within 24 hours.
* **Triage & Assessment**: Within 72 hours.
* **Fix & Public Advisory**: Coordinated disclosure within 30 days of confirmed vulnerability.

---

## 4. Key Security Controls

### Cryptographic Credential Protection (Windows DPAPI)
All authentication tokens (GitHub OAuth, session credentials) stored on client machines are encrypted at rest using the **Windows Data Protection API (DPAPI)** (`CryptProtectData`) tied to the active Windows user logon context. Even if physical files in `%APPDATA%\CodeSync` are accessed by unauthorized local processes, secrets cannot be decrypted outside the user's security context.

### Encrypted In-Transit Communications
All network traffic between local daemons and the cloud relay is encrypted with **TLS 1.3** and forward secrecy. 

### Least-Privilege OAuth Scopes
CodeSync requests only the minimum necessary GitHub OAuth scopes (`read:user`, `user:email`, `repo`). We never request broad administrative organization permissions, billing access, or webhook manipulation rights.

### Path Traversal & Injection Prevention
All local filesystem paths passed through IPC or WebSocket commands are strictly normalized and confined to the registered project directory boundary. Requests attempting directory traversal (`../`) are rejected immediately with security alerts.
