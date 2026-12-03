/**
 * @codesync/ui — Design Tokens
 * Series-A Developer SaaS Design System (Linear / Raycast / Vercel aesthetic)
 */

export interface ColorScale {
  canvas: string;
  header: string;
  sidebar: string;
  surface: string;
  surfaceElevated: string;
  surfaceHover: string;
  surfaceActive: string;
  input: string;
  borderSubtle: string;
  borderActive: string;
  borderFocus: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  primary: string;
  primaryHover: string;
  primaryActive: string;
  accent: string;
  accentSubtle: string;
  success: string;
  successBg: string;
  warning: string;
  warningBg: string;
  danger: string;
  dangerBg: string;
}

export const darkTokens: ColorScale = {
  canvas: '#080b11',
  header: '#0c101a',
  sidebar: '#0a0e17',
  surface: '#0f172a',
  surfaceElevated: '#151f34',
  surfaceHover: '#1c2842',
  surfaceActive: '#223253',
  input: '#090e18',
  borderSubtle: '#1e293b',
  borderActive: '#2e3e57',
  borderFocus: '#0284c7',
  textPrimary: '#f8fafc',
  textSecondary: '#94a3b8',
  textMuted: '#64748b',
  primary: '#0284c7',
  primaryHover: '#0369a1',
  primaryActive: '#075985',
  accent: '#38bdf8',
  accentSubtle: 'rgba(56, 189, 248, 0.12)',
  success: '#10b981',
  successBg: 'rgba(16, 185, 129, 0.12)',
  warning: '#f59e0b',
  warningBg: 'rgba(245, 158, 11, 0.12)',
  danger: '#ef4444',
  dangerBg: 'rgba(239, 68, 68, 0.12)',
};

export const lightTokens: ColorScale = {
  canvas: '#f8fafc',
  header: '#ffffff',
  sidebar: '#f1f5f9',
  surface: '#ffffff',
  surfaceElevated: '#ffffff',
  surfaceHover: '#f8fafc',
  surfaceActive: '#e2e8f0',
  input: '#ffffff',
  borderSubtle: '#e2e8f0',
  borderActive: '#cbd5e1',
  borderFocus: '#0284c7',
  textPrimary: '#0f172a',
  textSecondary: '#475569',
  textMuted: '#94a3b8',
  primary: '#0284c7',
  primaryHover: '#0369a1',
  primaryActive: '#075985',
  accent: '#0284c7',
  accentSubtle: 'rgba(2, 132, 199, 0.08)',
  success: '#059669',
  successBg: 'rgba(16, 185, 129, 0.1)',
  warning: '#d97706',
  warningBg: 'rgba(245, 158, 11, 0.1)',
  danger: '#dc2626',
  dangerBg: 'rgba(239, 68, 68, 0.1)',
};

export const typography = {
  fontSans: '"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", sans-serif',
  fontMono: '"JetBrains Mono", "SF Mono", Menlo, Consolas, "Courier New", monospace',
  sizes: {
    xs: '0.6875rem',  // 11px
    sm: '0.75rem',    // 12px
    base: '0.875rem', // 14px
    md: '1rem',       // 16px
    lg: '1.125rem',   // 18px
    xl: '1.25rem',    // 20px
    '2xl': '1.5rem',  // 24px
    '3xl': '1.875rem' // 30px
  },
  weights: {
    regular: '400',
    medium: '500',
    semibold: '600',
    bold: '700',
    extrabold: '800'
  }
};

export const motion = {
  durations: {
    fast: '150ms',
    normal: '200ms',
    slow: '250ms'
  },
  easings: {
    standard: 'cubic-bezier(0.16, 1, 0.3, 1)',
    accelerate: 'cubic-bezier(0.4, 0, 1, 1)',
    decelerate: 'cubic-bezier(0, 0, 0.2, 1)'
  }
};

export function generateCssVariables(): string {
  return `
    :root {
      --bg-canvas: ${darkTokens.canvas};
      --bg-header: ${darkTokens.header};
      --bg-sidebar: ${darkTokens.sidebar};
      --bg-surface: ${darkTokens.surface};
      --bg-surface-elevated: ${darkTokens.surfaceElevated};
      --bg-surface-hover: ${darkTokens.surfaceHover};
      --bg-surface-active: ${darkTokens.surfaceActive};
      --bg-input: ${darkTokens.input};
      --border-subtle: ${darkTokens.borderSubtle};
      --border-active: ${darkTokens.borderActive};
      --border-focus: ${darkTokens.borderFocus};
      --text-primary: ${darkTokens.textPrimary};
      --text-secondary: ${darkTokens.textSecondary};
      --text-muted: ${darkTokens.textMuted};
      --primary: ${darkTokens.primary};
      --primary-hover: ${darkTokens.primaryHover};
      --primary-active: ${darkTokens.primaryActive};
      --accent: ${darkTokens.accent};
      --accent-subtle: ${darkTokens.accentSubtle};
      --success: ${darkTokens.success};
      --success-bg: ${darkTokens.successBg};
      --warning: ${darkTokens.warning};
      --warning-bg: ${darkTokens.warningBg};
      --danger: ${darkTokens.danger};
      --danger-bg: ${darkTokens.dangerBg};

      --font-sans: ${typography.fontSans};
      --font-mono: ${typography.fontMono};

      --motion-fast: ${motion.durations.fast} ${motion.easings.standard};
      --motion-normal: ${motion.durations.normal} ${motion.easings.standard};
      --motion-slow: ${motion.durations.slow} ${motion.easings.standard};

      --shadow-sm: 0 1px 2px 0 rgba(0, 0, 0, 0.3);
      --shadow-md: 0 4px 12px 0 rgba(0, 0, 0, 0.4);
      --shadow-lg: 0 12px 28px -4px rgba(0, 0, 0, 0.5);
      --shadow-glow: 0 0 24px -4px rgba(56, 189, 248, 0.2);
    }

    [data-theme="light"] {
      --bg-canvas: ${lightTokens.canvas};
      --bg-header: ${lightTokens.header};
      --bg-sidebar: ${lightTokens.sidebar};
      --bg-surface: ${lightTokens.surface};
      --bg-surface-elevated: ${lightTokens.surfaceElevated};
      --bg-surface-hover: ${lightTokens.surfaceHover};
      --bg-surface-active: ${lightTokens.surfaceActive};
      --bg-input: ${lightTokens.input};
      --border-subtle: ${lightTokens.borderSubtle};
      --border-active: ${lightTokens.borderActive};
      --border-focus: ${lightTokens.borderFocus};
      --text-primary: ${lightTokens.textPrimary};
      --text-secondary: ${lightTokens.textSecondary};
      --text-muted: ${lightTokens.textMuted};
      --primary: ${lightTokens.primary};
      --primary-hover: ${lightTokens.primaryHover};
      --primary-active: ${lightTokens.primaryActive};
      --accent: ${lightTokens.accent};
      --accent-subtle: ${lightTokens.accentSubtle};
      --success: ${lightTokens.success};
      --success-bg: ${lightTokens.successBg};
      --warning: ${lightTokens.warning};
      --warning-bg: ${lightTokens.warningBg};
      --danger: ${lightTokens.danger};
      --danger-bg: ${lightTokens.dangerBg};

      --shadow-sm: 0 1px 2px 0 rgba(0, 0, 0, 0.05);
      --shadow-md: 0 4px 6px -1px rgba(0, 0, 0, 0.1);
      --shadow-lg: 0 10px 15px -3px rgba(0, 0, 0, 0.1);
      --shadow-glow: 0 0 20px -2px rgba(2, 132, 199, 0.15);
    }

    @media (prefers-reduced-motion: reduce) {
      * {
        animation-duration: 0.01ms !important;
        animation-iteration-count: 1 !important;
        transition-duration: 0.01ms !important;
      }
    }
  `;
}
