# @codesync/protocol

Shared communication contracts, event definitions, and protocol error types for CodeSync.

## Overview

This package defines the JSON-serializable protocol messages used across:
- **Daemon $\leftrightarrow$ Cloud Server**
- **Daemon $\leftrightarrow$ Local Integration Adapters**
- **Web Dashboard $\leftrightarrow$ Cloud Server**

## Key Features

- **Connection Events**: `connection:hello`, `connection:ack`, `connection:error`
- **Presence Events**: `presence:join`, `presence:update`, `presence:leave`
- **Task Events**: `task:declare`, `task:update`, `task:complete`, `task:cancel`
- **File Activity Events**: `file:activity`, `file:change`, `file:lock-warning`
- **Project Context Events**: `context:update`, `context:dependency-change`, `context:api-change`, `context:collision-warning`
- **Validation Events**: `validation:started`, `validation:updated`, `validation:completed`
- **Standardized Errors**: `ProtocolError`

## Security Guarantee

`@codesync/protocol` contains **zero provider-specific credentials, passwords, session tokens, or private AI reasoning payloads**. It is strictly infrastructure-agnostic and lightweight.
