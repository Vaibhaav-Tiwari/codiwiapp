/**
 * @codesync/ui — Component Primitives & Styling
 * Enterprise developer component library adhering to Linear / Raycast standards.
 */

import { icons } from '../icons/index.js';

export const componentStyles = `
  /* RESET & BASE */
  *, *::before, *::after {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
  }

  body {
    background-color: var(--bg-canvas);
    color: var(--text-primary);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.5;
    -webkit-font-smoothing: antialiased;
    -moz-osx-font-smoothing: grayscale;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    overflow-x: hidden;
  }

  /* BUTTONS */
  .btn {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    font-family: var(--font-sans);
    font-size: 0.875rem;
    font-weight: 500;
    line-height: 1;
    padding: 0.55rem 1rem;
    border-radius: 6px;
    border: 1px solid transparent;
    cursor: pointer;
    text-decoration: none;
    transition: background-color var(--motion-fast), border-color var(--motion-fast), box-shadow var(--motion-fast), transform var(--motion-fast);
    user-select: none;
    white-space: nowrap;
  }

  .btn:active {
    transform: scale(0.98);
  }

  .btn:focus-visible {
    outline: 2px solid var(--border-focus);
    outline-offset: 2px;
  }

  .btn-primary {
    background-color: var(--primary);
    color: #ffffff;
    border-color: var(--primary);
    box-shadow: 0 1px 2px rgba(0, 0, 0, 0.2);
  }
  .btn-primary:hover {
    background-color: var(--primary-hover);
    border-color: var(--primary-hover);
  }

  .btn-secondary {
    background-color: var(--bg-surface-elevated);
    color: var(--text-primary);
    border-color: var(--border-subtle);
  }
  .btn-secondary:hover {
    background-color: var(--bg-surface-hover);
    border-color: var(--border-active);
  }

  .btn-ghost {
    background-color: transparent;
    color: var(--text-secondary);
    border-color: transparent;
  }
  .btn-ghost:hover {
    background-color: var(--bg-surface-hover);
    color: var(--text-primary);
  }

  .btn-danger {
    background-color: var(--danger-bg);
    color: var(--danger);
    border-color: rgba(239, 68, 68, 0.3);
  }
  .btn-danger:hover {
    background-color: var(--danger);
    color: #ffffff;
  }

  .btn-github {
    background-color: #24292f;
    color: #ffffff;
    border-color: rgba(255, 255, 255, 0.15);
  }
  .btn-github:hover {
    background-color: #32383f;
  }

  .btn-google {
    background-color: #ffffff;
    color: #1f2937;
    border-color: #e5e7eb;
  }
  .btn-google:hover {
    background-color: #f3f4f6;
  }

  /* INPUT & SELECT */
  .input, .select {
    width: 100%;
    font-family: var(--font-sans);
    font-size: 0.875rem;
    color: var(--text-primary);
    background-color: var(--bg-input);
    border: 1px solid var(--border-subtle);
    border-radius: 6px;
    padding: 0.55rem 0.75rem;
    transition: border-color var(--motion-fast), box-shadow var(--motion-fast);
    outline: none;
  }

  .input:hover, .select:hover {
    border-color: var(--border-active);
  }

  .input:focus, .select:focus {
    border-color: var(--border-focus);
    box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.25);
  }

  .input::placeholder {
    color: var(--text-muted);
  }

  .input-mono {
    font-family: var(--font-mono);
    font-size: 0.8125rem;
  }

  .input-readonly {
    background-color: var(--bg-surface);
    color: var(--text-secondary);
    cursor: default;
  }

  /* STATUS PILL & BADGES */
  .status-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    font-size: 0.75rem;
    font-weight: 500;
    padding: 0.2rem 0.6rem;
    border-radius: 9999px;
    line-height: 1;
    border: 1px solid transparent;
  }

  .status-pill .dot {
    width: 6px;
    height: 6px;
    border-radius: 50%;
  }

  .status-pill-synced {
    background-color: var(--success-bg);
    color: #34d399;
    border-color: rgba(16, 185, 129, 0.3);
  }
  .status-pill-synced .dot {
    background-color: #10b981;
    box-shadow: 0 0 6px #10b981;
    animation: pulse-dot 2.5s infinite;
  }

  .status-pill-syncing {
    background-color: var(--warning-bg);
    color: #fbbf24;
    border-color: rgba(245, 158, 11, 0.3);
  }
  .status-pill-syncing .dot {
    background-color: #f59e0b;
    box-shadow: 0 0 6px #f59e0b;
    animation: pulse-dot 1.2s infinite;
  }

  .status-pill-offline {
    background-color: var(--danger-bg);
    color: #f87171;
    border-color: rgba(239, 68, 68, 0.3);
  }
  .status-pill-offline .dot {
    background-color: #ef4444;
  }

  @keyframes pulse-dot {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.5; transform: scale(0.85); }
  }

  /* TABS */
  .tab-pills {
    display: flex;
    background-color: var(--bg-input);
    border: 1px solid var(--border-subtle);
    border-radius: 8px;
    padding: 3px;
    gap: 2px;
  }

  .tab-pill {
    flex: 1;
    text-align: center;
    padding: 0.4rem 0.75rem;
    font-size: 0.8125rem;
    font-weight: 500;
    color: var(--text-secondary);
    border-radius: 6px;
    cursor: pointer;
    background: transparent;
    border: none;
    transition: background-color var(--motion-fast), color var(--motion-fast);
  }

  .tab-pill:hover {
    color: var(--text-primary);
  }

  .tab-pill.active {
    background-color: var(--bg-surface-elevated);
    color: var(--text-primary);
    box-shadow: 0 1px 3px rgba(0, 0, 0, 0.3);
  }

  /* MODALS & BACKDROP */
  .modal-overlay {
    position: fixed;
    top: 0; left: 0; right: 0; bottom: 0;
    background-color: rgba(0, 0, 0, 0.75);
    backdrop-filter: blur(8px);
    display: flex;
    align-items: center;
    justify-content: center;
    z-index: 1000;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--motion-normal);
  }

  .modal-overlay.active {
    opacity: 1;
    pointer-events: auto;
  }

  .modal-card {
    background-color: var(--bg-surface);
    border: 1px solid var(--border-subtle);
    border-radius: 12px;
    width: 90%;
    max-width: 520px;
    padding: 1.75rem;
    box-shadow: 0 20px 40px rgba(0, 0, 0, 0.6);
    transform: translateY(8px);
    transition: transform var(--motion-normal);
  }

  .modal-overlay.active .modal-card {
    transform: translateY(0);
  }

  /* COMMAND PALETTE (Ctrl+K) */
  .command-palette {
    position: fixed;
    top: 15%;
    left: 50%;
    transform: translateX(-50%) scale(0.96);
    width: 90%;
    max-width: 600px;
    background-color: var(--bg-surface);
    border: 1px solid var(--border-active);
    border-radius: 12px;
    box-shadow: 0 24px 64px rgba(0, 0, 0, 0.8), 0 0 0 1px var(--border-active);
    z-index: 2000;
    overflow: hidden;
    opacity: 0;
    pointer-events: none;
    transition: opacity var(--motion-fast), transform var(--motion-fast);
  }

  .command-palette.active {
    opacity: 1;
    pointer-events: auto;
    transform: translateX(-50%) scale(1);
  }

  .cmd-input-wrap {
    display: flex;
    align-items: center;
    padding: 0.85rem 1.25rem;
    border-bottom: 1px solid var(--border-subtle);
    gap: 0.75rem;
  }

  .cmd-input {
    flex: 1;
    background: transparent;
    border: none;
    color: var(--text-primary);
    font-size: 1rem;
    outline: none;
  }

  .cmd-list {
    max-height: 320px;
    overflow-y: auto;
    padding: 0.5rem;
  }

  .cmd-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.6rem 0.85rem;
    border-radius: 6px;
    color: var(--text-secondary);
    font-size: 0.875rem;
    cursor: pointer;
    transition: background-color var(--motion-fast), color var(--motion-fast);
  }

  .cmd-item:hover, .cmd-item.selected {
    background-color: var(--bg-surface-hover);
    color: var(--text-primary);
  }

  .cmd-shortcut {
    font-family: var(--font-mono);
    font-size: 0.6875rem;
    background-color: var(--bg-surface-elevated);
    border: 1px solid var(--border-subtle);
    padding: 0.15rem 0.35rem;
    border-radius: 4px;
    color: var(--text-muted);
  }

  /* AVATAR STACK */
  .avatar-stack {
    display: inline-flex;
    align-items: center;
  }

  .avatar-stack .avatar {
    width: 26px;
    height: 26px;
    border-radius: 50%;
    border: 2px solid var(--bg-header);
    margin-left: -6px;
    background-color: var(--bg-surface-elevated);
    color: var(--accent);
    font-size: 0.6875rem;
    font-weight: 600;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .avatar-stack .avatar:first-child {
    margin-left: 0;
  }

  /* TOAST */
  .toast-container {
    position: fixed;
    bottom: 24px;
    right: 24px;
    display: flex;
    flex-direction: column;
    gap: 8px;
    z-index: 3000;
    pointer-events: none;
  }

  .toast {
    background-color: var(--bg-surface-elevated);
    border: 1px solid var(--border-active);
    color: var(--text-primary);
    padding: 0.65rem 1rem;
    border-radius: 8px;
    font-size: 0.8125rem;
    box-shadow: 0 12px 24px rgba(0, 0, 0, 0.5);
    display: flex;
    align-items: center;
    gap: 0.6rem;
    animation: toast-in 0.2s cubic-bezier(0.16, 1, 0.3, 1);
    pointer-events: auto;
  }

  @keyframes toast-in {
    from { opacity: 0; transform: translateY(12px) scale(0.96); }
    to { opacity: 1; transform: translateY(0) scale(1); }
  }

  /* SKELETON LOADERS */
  .skeleton {
    background: linear-gradient(90deg, var(--bg-surface-elevated) 25%, var(--bg-surface-hover) 50%, var(--bg-surface-elevated) 75%);
    background-size: 200% 100%;
    animation: skeleton-shimmer 1.8s infinite;
    border-radius: 4px;
  }

  @keyframes skeleton-shimmer {
    0% { background-position: 200% 0; }
    100% { background-position: -200% 0; }
  }

  /* EMPTY STATE */
  .empty-state {
    padding: 2.5rem 1rem;
    text-align: center;
    color: var(--text-muted);
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.75rem;
  }

  .empty-state-icon {
    color: var(--text-muted);
    opacity: 0.6;
    margin-bottom: 0.25rem;
  }

  .empty-state-title {
    font-size: 0.9375rem;
    font-weight: 600;
    color: var(--text-secondary);
  }

  .empty-state-desc {
    font-size: 0.8125rem;
    max-width: 320px;
    line-height: 1.4;
  }
`;
