# @codesync/adapter-sdk

Provider-agnostic SDK defining standard interfaces for AI coding environment integration adapters.

## Overview

`@codesync/adapter-sdk` establishes the contract between local coding environments (Google Antigravity, Cursor, OpenAI Codex, Claude Code, VS Code / Copilot) and the CodeSync collaboration core.

## Key Interfaces

- **`CodingEnvironmentAdapter`**: Core adapter interface for project detection, capability querying, and task reporting.
- **`AdapterCapabilities`**: Truthful capability flags (e.g., `canDetectProjectPath`, `canDeclareTask`, `canObserveFileActivity`, `canDetectIntent`).
- **`EnvironmentInfo`**: Metadata describing the provider (`antigravity`, `cursor`, `codex`, `claude-code`, `vscode`).
- **`TaskDeclaration`**: Initial task declaration contract supporting estimated `intendedFiles: string[] | "unknown"`.
- **`TaskStatusUpdate`**: Task lifecycle status reporting (`declared`, `active`, `blocked`, `completed`, `cancelled`).

## Security & Privacy Boundary

Adapters MUST NOT request, store, or transmit provider passwords, session cookies, API keys, private tokens, or hidden AI chain-of-thought reasoning.
