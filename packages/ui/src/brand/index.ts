/**
 * @codesync/ui — Brand Assets
 * Modern vector brand logos, wordmarks, and visual marks.
 */

export const brand = {
  name: 'CodeSync',
  tagline: 'Real-Time Automatic Code Synchronization',
  version: '1.2.0',

  /**
   * Primary Logo Mark (SVG)
   * Interlocking dual code sync arcs with gradient glow.
   */
  logoMark: (size = 32) => `
    <svg width="${size}" height="${size}" viewBox="0 0 32 32" fill="none" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="csGradient1" x1="2" y1="2" x2="30" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" />
          <stop offset="100%" stop-color="#6366f1" />
        </linearGradient>
        <linearGradient id="csGlow" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stop-color="#38bdf8" stop-opacity="0.3" />
          <stop offset="100%" stop-color="#818cf8" stop-opacity="0.1" />
        </linearGradient>
      </defs>
      <rect x="1" y="1" width="30" height="30" rx="8" fill="#0b111e" stroke="#1e293b" stroke-width="1.5" />
      <path d="M11 9L6 16L11 23" stroke="#38bdf8" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" />
      <path d="M21 9L26 16L21 23" stroke="#818cf8" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round" />
      <circle cx="16" cy="16" r="2.5" fill="#34d399" />
    </svg>
  `.trim(),

  /**
   * Full Horizontal Wordmark (SVG)
   */
  wordmark: (height = 28) => `
    <div style="display:inline-flex; align-items:center; gap:0.6rem; user-select:none;">
      ${brand.logoMark(height)}
      <span style="font-family:'Inter', -apple-system, sans-serif; font-size:${Math.round(height * 0.72)}px; font-weight:800; letter-spacing:-0.03em; color:#ffffff;">
        Code<span style="color:#38bdf8;">Sync</span>
      </span>
    </div>
  `.trim()
};
