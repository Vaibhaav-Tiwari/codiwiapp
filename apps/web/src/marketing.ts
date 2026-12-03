/**
 * @codesync/web — Marketing Website & Documentation Portal
 * Enterprise-grade marketing pages for CodeSync.
 */

export function renderMarketingNav(activePage: string): string {
  const links = [
    { href: '/', label: 'Product', id: 'home' },
    { href: '/how-it-works', label: 'How It Works', id: 'how-it-works' },
    { href: '/security', label: 'Security', id: 'security' },
    { href: '/pricing', label: 'Pricing', id: 'pricing' },
    { href: '/changelog', label: 'Changelog', id: 'changelog' },
    { href: '/docs', label: 'Docs', id: 'docs' },
    { href: '/about', label: 'About', id: 'about' },
  ];

  return `
    <header class="nav-bar">
      <div class="nav-container">
        <a href="/" class="nav-brand">
          <div class="brand-icon">
            <svg width="22" height="22" viewBox="0 0 32 32" fill="none">
              <rect x="1" y="1" width="30" height="30" rx="8" fill="#0b111e" stroke="#1e293b" stroke-width="1.5"/>
              <path d="M11 9L6 16L11 23" stroke="#38bdf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M21 9L26 16L21 23" stroke="#818cf8" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>
              <circle cx="16" cy="16" r="2.5" fill="#34d399"/>
            </svg>
          </div>
          <span class="brand-text">Code<span class="brand-accent">Sync</span></span>
          <span class="version-tag">v1.2.0</span>
        </a>

        <nav class="nav-links">
          ${links.map(l => `
            <a href="${l.href}" class="nav-link ${activePage === l.id ? 'active' : ''}">${l.label}</a>
          `).join('')}
        </nav>

        <div class="nav-actions">
          <a href="/login" class="btn btn-ghost">Log In</a>
          <a href="/download" class="btn btn-primary">
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
            Download for Windows
          </a>
        </div>
      </div>
    </header>
  `;
}

export function renderMarketingFooter(): string {
  return `
    <footer class="footer">
      <div class="footer-container">
        <div class="footer-brand-col">
          <div class="brand-text" style="font-size:1.15rem; margin-bottom:0.6rem;">Code<span class="brand-accent">Sync</span></div>
          <p class="footer-desc">Real-time automatic code synchronization for distributed engineering teams. Conflict-safe, CRDT-powered, and native to Windows.</p>
          <div class="footer-copy">© 2026 CodeSync Technologies Inc. Released under the MIT License.</div>
        </div>

        <div class="footer-col">
          <div class="footer-heading">Product</div>
          <a href="/download" class="footer-link">Download Desktop</a>
          <a href="/pricing" class="footer-link">Pricing Plans</a>
          <a href="/security" class="footer-link">Security & Trust</a>
          <a href="/changelog" class="footer-link">Release Notes</a>
        </div>

        <div class="footer-col">
          <div class="footer-heading">Developers</div>
          <a href="/docs" class="footer-link">Documentation</a>
          <a href="/docs#architecture" class="footer-link">CRDT Architecture</a>
          <a href="/docs#protocol" class="footer-link">Protocol Reference</a>
          <a href="https://github.com/codesync/codesync" target="_blank" class="footer-link">GitHub Repository</a>
        </div>

        <div class="footer-col">
          <div class="footer-heading">Company</div>
          <a href="/about" class="footer-link">About Us</a>
          <a href="/about#principles" class="footer-link">Engineering Principles</a>
          <a href="/security#compliance" class="footer-link">Privacy & Compliance</a>
          <a href="mailto:support@codesync.dev" class="footer-link">Contact Support</a>
        </div>
      </div>
    </footer>
  `;
}

export function getMarketingStyles(): string {
  return `
    :root {
      --bg-base: #090d16;
      --bg-surface: #0f172a;
      --bg-card: #131d33;
      --border-subtle: #1e293b;
      --border-accent: #334155;
      --text-primary: #f8fafc;
      --text-secondary: #94a3b8;
      --text-muted: #64748b;
      --accent-cyan: #38bdf8;
      --accent-indigo: #818cf8;
      --accent-emerald: #34d399;
      --accent-amber: #fbbf24;
      --font-sans: 'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;
      --font-mono: 'JetBrains Mono', 'Fira Code', monospace;
    }

    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      background: var(--bg-base);
      color: var(--text-primary);
      font-family: var(--font-sans);
      line-height: 1.6;
      -webkit-font-smoothing: antialiased;
    }

    a { color: inherit; text-decoration: none; }

    /* NAVBAR */
    .nav-bar {
      position: sticky;
      top: 0;
      z-index: 1000;
      background: rgba(9, 13, 22, 0.85);
      backdrop-filter: blur(12px);
      border-bottom: 1px solid var(--border-subtle);
    }
    .nav-container {
      max-width: 1200px;
      margin: 0 auto;
      padding: 0.9rem 1.5rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .nav-brand {
      display: flex;
      align-items: center;
      gap: 0.65rem;
      font-weight: 800;
      font-size: 1.15rem;
      letter-spacing: -0.02em;
    }
    .brand-accent { color: var(--accent-cyan); }
    .version-tag {
      font-size: 0.7rem;
      font-weight: 700;
      background: rgba(56, 189, 248, 0.15);
      color: var(--accent-cyan);
      border: 1px solid rgba(56, 189, 248, 0.3);
      padding: 0.15rem 0.45rem;
      border-radius: 999px;
    }
    .nav-links {
      display: flex;
      align-items: center;
      gap: 1.75rem;
    }
    .nav-link {
      font-size: 0.88rem;
      font-weight: 500;
      color: var(--text-secondary);
      transition: color 150ms ease;
    }
    .nav-link:hover, .nav-link.active {
      color: #fff;
    }
    .nav-actions {
      display: flex;
      align-items: center;
      gap: 0.85rem;
    }

    /* BUTTONS */
    .btn {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.6rem 1.15rem;
      border-radius: 8px;
      font-size: 0.88rem;
      font-weight: 600;
      cursor: pointer;
      transition: all 150ms ease;
      border: 1px solid transparent;
      user-select: none;
    }
    .btn-primary {
      background: var(--accent-cyan);
      color: #090d16;
    }
    .btn-primary:hover {
      background: #7dd3fc;
      box-shadow: 0 0 20px rgba(56, 189, 248, 0.35);
      transform: translateY(-1px);
    }
    .btn-ghost {
      background: transparent;
      color: var(--text-secondary);
    }
    .btn-ghost:hover {
      color: #fff;
    }
    .btn-outline {
      background: rgba(15, 23, 42, 0.6);
      border-color: var(--border-subtle);
      color: #fff;
    }
    .btn-outline:hover {
      background: var(--bg-surface);
      border-color: var(--accent-cyan);
    }

    /* HERO SECTION */
    .hero {
      padding: 5rem 1.5rem 4rem 1.5rem;
      text-align: center;
      max-width: 1200px;
      margin: 0 auto;
    }
    .hero-badge {
      display: inline-flex;
      align-items: center;
      gap: 0.5rem;
      padding: 0.35rem 0.85rem;
      border-radius: 999px;
      background: rgba(99, 102, 241, 0.12);
      border: 1px solid rgba(99, 102, 241, 0.3);
      color: var(--accent-indigo);
      font-size: 0.82rem;
      font-weight: 600;
      margin-bottom: 1.5rem;
    }
    .hero-title {
      font-size: 3.5rem;
      font-weight: 800;
      letter-spacing: -0.04em;
      line-height: 1.15;
      margin-bottom: 1.25rem;
      background: linear-gradient(180deg, #ffffff 40%, #94a3b8 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .hero-sub {
      font-size: 1.25rem;
      color: var(--text-secondary);
      max-width: 680px;
      margin: 0 auto 2.5rem auto;
      line-height: 1.55;
    }
    .hero-cta-group {
      display: flex;
      align-items: center;
      justify-content: center;
      gap: 1rem;
      margin-bottom: 3.5rem;
    }

    /* DUAL PANE LIVE SYNC DEMO */
    .demo-container {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 12px;
      box-shadow: 0 25px 60px rgba(0, 0, 0, 0.7);
      overflow: hidden;
      margin-bottom: 4.5rem;
    }
    .demo-header {
      background: #090e1a;
      border-bottom: 1px solid var(--border-subtle);
      padding: 0.65rem 1.25rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .window-dots {
      display: flex;
      gap: 6px;
    }
    .dot {
      width: 10px;
      height: 10px;
      border-radius: 50%;
    }
    .dot-red { background: #ef4444; }
    .dot-yellow { background: #f59e0b; }
    .dot-green { background: #10b981; }
    .demo-status-pill {
      font-family: var(--font-mono);
      font-size: 0.75rem;
      color: var(--accent-emerald);
      display: flex;
      align-items: center;
      gap: 0.4rem;
    }
    .pulse-dot {
      width: 6px;
      height: 6px;
      background: var(--accent-emerald);
      border-radius: 50%;
      animation: pulse 1.5s infinite;
    }
    @keyframes pulse {
      0%, 100% { opacity: 1; transform: scale(1); }
      50% { opacity: 0.4; transform: scale(0.85); }
    }
    .demo-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      divide-x: 1px solid var(--border-subtle);
    }
    .editor-pane {
      background: #0b111e;
      padding: 1.5rem;
      text-align: left;
      font-family: var(--font-mono);
      font-size: 0.85rem;
      line-height: 1.6;
    }
    .editor-pane:first-child {
      border-right: 1px solid var(--border-subtle);
    }
    .pane-title {
      font-size: 0.78rem;
      color: var(--text-muted);
      margin-bottom: 1rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
    }
    .typing-cursor {
      display: inline-block;
      width: 7px;
      height: 15px;
      background: var(--accent-cyan);
      vertical-align: text-bottom;
      animation: blink 1s step-end infinite;
    }
    @keyframes blink { 0%, 100% { opacity: 1; } 50% { opacity: 0; } }

    /* FEATURE GRID */
    .section {
      max-width: 1200px;
      margin: 0 auto;
      padding: 5rem 1.5rem;
    }
    .section-header {
      text-align: center;
      margin-bottom: 3.5rem;
    }
    .section-title {
      font-size: 2.25rem;
      font-weight: 800;
      letter-spacing: -0.03em;
      margin-bottom: 0.85rem;
    }
    .section-subtitle {
      font-size: 1.05rem;
      color: var(--text-secondary);
      max-width: 580px;
      margin: 0 auto;
    }
    .grid-3 {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 1.75rem;
    }
    .feature-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 12px;
      padding: 2rem;
      transition: all 200ms ease;
    }
    .feature-card:hover {
      border-color: var(--border-accent);
      transform: translateY(-2px);
    }
    .feature-icon {
      width: 44px;
      height: 44px;
      border-radius: 10px;
      background: rgba(56, 189, 248, 0.1);
      border: 1px solid rgba(56, 189, 248, 0.25);
      color: var(--accent-cyan);
      display: flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 1.25rem;
    }
    .feature-title {
      font-size: 1.15rem;
      font-weight: 700;
      margin-bottom: 0.6rem;
      color: #fff;
    }
    .feature-desc {
      font-size: 0.9rem;
      color: var(--text-secondary);
      line-height: 1.55;
    }

    /* HOW IT WORKS DIAGRAM */
    .flow-diagram {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 12px;
      padding: 2.5rem;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 1rem;
      overflow-x: auto;
    }
    .flow-node {
      background: #0b111e;
      border: 1px solid var(--border-subtle);
      border-radius: 10px;
      padding: 1.25rem;
      text-align: center;
      min-width: 170px;
    }
    .flow-arrow {
      color: var(--accent-cyan);
      font-size: 1.5rem;
      font-weight: bold;
    }

    /* PRICING TABLE */
    .pricing-grid {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 2rem;
    }
    .pricing-card {
      background: var(--bg-surface);
      border: 1px solid var(--border-subtle);
      border-radius: 12px;
      padding: 2.5rem;
      display: flex;
      flex-direction: column;
      position: relative;
    }
    .pricing-card.featured {
      border-color: var(--accent-cyan);
      box-shadow: 0 0 40px rgba(56, 189, 248, 0.15);
    }
    .pricing-badge {
      position: absolute;
      top: -12px;
      left: 50%;
      transform: translateX(-50%);
      background: var(--accent-cyan);
      color: #090d16;
      font-weight: 700;
      font-size: 0.72rem;
      padding: 0.2rem 0.75rem;
      border-radius: 999px;
    }
    .plan-name { font-size: 1.25rem; font-weight: 700; margin-bottom: 0.4rem; }
    .plan-desc { font-size: 0.85rem; color: var(--text-secondary); margin-bottom: 1.5rem; }
    .plan-price { font-size: 2.5rem; font-weight: 800; margin-bottom: 0.25rem; }
    .plan-period { font-size: 0.85rem; color: var(--text-muted); margin-bottom: 1.75rem; }
    .plan-features { list-style: none; display: flex; flex-direction: column; gap: 0.75rem; font-size: 0.88rem; color: var(--text-secondary); margin-bottom: 2rem; flex-grow: 1; }
    .plan-features li { display: flex; align-items: center; gap: 0.5rem; }
    .check-icon { color: var(--accent-emerald); font-weight: bold; }

    /* FOOTER */
    .footer {
      border-top: 1px solid var(--border-subtle);
      background: #070a12;
      padding: 4rem 1.5rem 3rem 1.5rem;
    }
    .footer-container {
      max-width: 1200px;
      margin: 0 auto;
      display: grid;
      grid-template-columns: 2fr 1fr 1fr 1fr;
      gap: 3rem;
    }
    .footer-desc { font-size: 0.85rem; color: var(--text-secondary); max-width: 320px; margin-bottom: 1.5rem; line-height: 1.5; }
    .footer-copy { font-size: 0.75rem; color: var(--text-muted); }
    .footer-heading { font-size: 0.88rem; font-weight: 700; color: #fff; margin-bottom: 1rem; }
    .footer-col { display: flex; flex-direction: column; gap: 0.65rem; }
    .footer-link { font-size: 0.85rem; color: var(--text-secondary); transition: color 150ms ease; }
    .footer-link:hover { color: #fff; }

    @media (max-width: 900px) {
      .grid-3, .pricing-grid, .footer-container { grid-template-columns: 1fr; }
      .demo-grid { grid-template-columns: 1fr; }
      .hero-title { font-size: 2.5rem; }
      .nav-links { display: none; }
    }
  `;
}

export function renderHomePage(): string {
  return `
    ${renderMarketingNav('home')}
    
    <main>
      <!-- HERO -->
      <section class="hero">
        <div class="hero-badge">
          <span>⚡ Series-A Ready Engine</span>
          <span>•</span>
          <span>WebView2 Evergreen + CRDT</span>
        </div>
        <h1 class="hero-title">Build together.<br/>Stay perfectly in sync.</h1>
        <p class="hero-sub">Real-time collaborative code synchronization for engineering teams. Sub-20ms latency, deterministic CRDT merge, and zero cloud source code retention.</p>
        
        <div class="hero-cta-group">
          <a href="/download" class="btn btn-primary" style="padding:0.75rem 1.5rem; font-size:1rem;">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
            Download for Windows (x64)
          </a>
          <a href="/docs" class="btn btn-outline" style="padding:0.75rem 1.5rem; font-size:1rem;">
            Explore Architecture
          </a>
        </div>

        <!-- DUAL PANE LIVE SYNC ANIMATED DEMO -->
        <div class="demo-container">
          <div class="demo-header">
            <div class="window-dots">
              <div class="dot dot-red"></div>
              <div class="dot dot-yellow"></div>
              <div class="dot dot-green"></div>
            </div>
            <div style="font-size:0.8rem; font-weight:600; color:var(--text-secondary);">SkyOps Core — live-sync session</div>
            <div class="demo-status-pill">
              <div class="pulse-dot"></div>
              <span>Live CRDT Relay • 18ms</span>
            </div>
          </div>
          <div class="demo-grid">
            <!-- PANE 1 -->
            <div class="editor-pane">
              <div class="pane-title">
                <span style="color:#fff; font-weight:600;">Alice (San Francisco) — VS Code</span>
                <span style="color:var(--accent-cyan);">src/engine.ts</span>
              </div>
              <div style="color:var(--text-muted); margin-bottom:0.4rem;">// Real-time Lamport CRDT Operation</div>
              <div><span style="color:#f43f5e;">export async function</span> <span style="color:#38bdf8;">syncState</span>(ctx: <span style="color:#facc15;">SyncContext</span>) {</div>
              <div style="padding-left:1.5rem;"><span style="color:#f43f5e;">const</span> patch = <span style="color:#34d399;">await</span> ctx.computeChangeSet();</div>
              <div style="padding-left:1.5rem; background:rgba(52, 211, 153, 0.1); border-left:2px solid #34d399;"><span style="color:#f43f5e;">return</span> ctx.relay.broadcast(patch); <span class="typing-cursor"></span></div>
              <div>}</div>
            </div>

            <!-- PANE 2 -->
            <div class="editor-pane">
              <div class="pane-title">
                <span style="color:#fff; font-weight:600;">Bob (London) — Codiwi Desktop</span>
                <span style="color:var(--accent-indigo);">src/engine.ts</span>
              </div>
              <div style="color:var(--text-muted); margin-bottom:0.4rem;">// Received via Secure Relay (18ms)</div>
              <div><span style="color:#f43f5e;">export async function</span> <span style="color:#38bdf8;">syncState</span>(ctx: <span style="color:#facc15;">SyncContext</span>) {</div>
              <div style="padding-left:1.5rem;"><span style="color:#f43f5e;">const</span> patch = <span style="color:#34d399;">await</span> ctx.computeChangeSet();</div>
              <div style="padding-left:1.5rem; background:rgba(99, 102, 241, 0.12); border-left:2px solid #818cf8;"><span style="color:#f43f5e;">return</span> ctx.relay.broadcast(patch);</div>
              <div>}</div>
            </div>
          </div>
        </div>
      </section>

      <!-- FEATURES SECTION -->
      <section class="section" id="features">
        <div class="section-header">
          <h2 class="section-title">Engineered for High-Velocity Engineering Teams</h2>
          <p class="section-subtitle">No git merge conflicts while pairing. Codiwi synchronizes files continuously in the background using mathematical CRDT determinism.</p>
        </div>

        <div class="grid-3">
          <div class="feature-card">
            <div class="feature-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polygon></svg>
            </div>
            <div class="feature-title">Deterministic CRDT Engine</div>
            <div class="feature-desc">Operations ordered by monotonic logical clocks. Edits to distinct files or non-overlapping line ranges merge seamlessly without manual intervention.</div>
          </div>

          <div class="feature-card">
            <div class="feature-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><line x1="6" y1="3" x2="6" y2="15"></line><circle cx="18" cy="6" r="3"></circle><circle cx="6" cy="18" r="3"></circle><path d="M18 9a9 9 0 0 1-9 9"></path></svg>
            </div>
            <div class="feature-title">GitHub Native Integration</div>
            <div class="feature-desc">Real OAuth 2.0 authorization, branch detection, and zero-configuration repository discovery. Connect your organization in seconds.</div>
          </div>

          <div class="feature-card">
            <div class="feature-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path></svg>
            </div>
            <div class="feature-title">Windows DPAPI Token Security</div>
            <div class="feature-desc">Access tokens are encrypted at rest using Windows Data Protection API (DPAPI) and Windows Credential Manager. Zero tokens in plaintext JSON.</div>
          </div>

          <div class="feature-card">
            <div class="feature-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="3" width="20" height="14" rx="2" ry="2"></rect><line x1="8" y1="21" x2="16" y2="21"></line><line x1="12" y1="17" x2="12" y2="21"></line></svg>
            </div>
            <div class="feature-title">Evergreen WebView2 Runtime</div>
            <div class="feature-desc">Hardware-accelerated Chromium rendering replacing legacy WebBrowser components with zero white-flash on launch.</div>
          </div>

          <div class="feature-card">
            <div class="feature-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 3a3 3 0 0 0-3 3v12a3 3 0 0 0 3 3 3 3 0 0 0 3-3 3 3 0 0 0-3-3H6a3 3 0 0 0-3 3 3 3 0 0 0 3 3 3 3 0 0 0 3-3V6a3 3 0 0 0-3-3 3 3 0 0 0-3 3 3 3 0 0 0 3 3h12a3 3 0 0 0 3-3 3 3 0 0 0-3-3z"></path></svg>
            </div>
            <div class="feature-title">Command Palette & Tray Hub</div>
            <div class="feature-desc">Press Ctrl+K anywhere for instant navigation, actions, and workspace switching. Runs seamlessly in your Windows system tray.</div>
          </div>

          <div class="feature-card">
            <div class="feature-icon">
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9Z"></path></svg>
            </div>
            <div class="feature-title">Zero Cloud Code Storage</div>
            <div class="feature-desc">Our cloud relay acts as a pure in-memory message transport. Your proprietary source code is never written to cloud disks or database stores.</div>
          </div>
        </div>
      </section>

      <!-- HOW IT WORKS -->
      <section class="section" id="how-it-works">
        <div class="section-header">
          <h2 class="section-title">How Real-Time CodeSync Works</h2>
          <p class="section-subtitle">Local filesystem changes are observed by kernel watchers, transformed into compact ChangeSets, and arbitrated via logical timestamps.</p>
        </div>

        <div class="flow-diagram">
          <div class="flow-node">
            <div style="font-weight:700; color:#fff; margin-bottom:0.25rem;">📁 Local Filesystem</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">Windows IO Ring / Watcher</div>
          </div>
          <div class="flow-arrow">→</div>
          <div class="flow-node">
            <div style="font-weight:700; color:var(--accent-cyan); margin-bottom:0.25rem;">⚡ CodeSync Daemon</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">CRDT Vector Engine</div>
          </div>
          <div class="flow-arrow">→</div>
          <div class="flow-node">
            <div style="font-weight:700; color:var(--accent-indigo); margin-bottom:0.25rem;">🔒 Cloud Relay</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">Encrypted Ephemeral WS</div>
          </div>
          <div class="flow-arrow">→</div>
          <div class="flow-node">
            <div style="font-weight:700; color:var(--accent-emerald); margin-bottom:0.25rem;">💻 Remote Peers</div>
            <div style="font-size:0.75rem; color:var(--text-secondary);">Concurrent Merge Apply</div>
          </div>
        </div>
      </section>

      <!-- PRICING PREVIEW -->
      <section class="section" id="pricing">
        <div class="section-header">
          <h2 class="section-title">Transparent, Developer-Friendly Pricing</h2>
          <p class="section-subtitle">Start syncing for free. Upgrade when your team needs centralized workspace administration.</p>
        </div>

        <div class="pricing-grid">
          <!-- FREE -->
          <div class="pricing-card">
            <div class="plan-name">Community</div>
            <div class="plan-desc">For open-source maintainers and indie developers.</div>
            <div class="plan-price">$0</div>
            <div class="plan-period">Free forever</div>
            <ul class="plan-features">
              <li><span class="check-icon">✓</span> Up to 3 simultaneous peers</li>
              <li><span class="check-icon">✓</span> Unlimited local repositories</li>
              <li><span class="check-icon">✓</span> CRDT conflict-safe synchronization</li>
              <li><span class="check-icon">✓</span> Community Discord support</li>
            </ul>
            <a href="/download" class="btn btn-outline" style="text-align:center; justify-content:center;">Download Free</a>
          </div>

          <!-- TEAM -->
          <div class="pricing-card featured">
            <div class="pricing-badge">MOST POPULAR</div>
            <div class="plan-name">Team</div>
            <div class="plan-desc">For fast-moving product teams collaborating daily.</div>
            <div class="plan-price">$18</div>
            <div class="plan-period">per user / month</div>
            <ul class="plan-features">
              <li><span class="check-icon">✓</span> Unlimited active collaborators</li>
              <li><span class="check-icon">✓</span> Priority global relay network (&lt;20ms)</li>
              <li><span class="check-icon">✓</span> GitHub Enterprise organization sync</li>
              <li><span class="check-icon">✓</span> Centralized invitation revocation</li>
              <li><span class="check-icon">✓</span> Priority email & Slack support</li>
            </ul>
            <a href="/login?plan=team" class="btn btn-primary" style="text-align:center; justify-content:center;">Start 14-Day Free Trial</a>
          </div>

          <!-- ENTERPRISE -->
          <div class="pricing-card">
            <div class="plan-name">Enterprise</div>
            <div class="plan-desc">For regulated industries requiring dedicated infrastructure.</div>
            <div class="plan-price">Custom</div>
            <div class="plan-period">billed annually</div>
            <ul class="plan-features">
              <li><span class="check-icon">✓</span> Self-hosted on-premises relay server</li>
              <li><span class="check-icon">✓</span> SAML SSO / Okta / Azure AD integration</li>
              <li><span class="check-icon">✓</span> SOC2 Type II compliance reports</li>
              <li><span class="check-icon">✓</span> Custom data retention policies</li>
              <li><span class="check-icon">✓</span> 99.99% uptime SLA & 24/7 pager support</li>
            </ul>
            <a href="mailto:sales@codesync.dev" class="btn btn-outline" style="text-align:center; justify-content:center;">Contact Enterprise Sales</a>
          </div>
        </div>
      </section>
    </main>

    ${renderMarketingFooter()}
  `;
}

export function renderDownloadPage(): string {
  return `
    ${renderMarketingNav('download')}
    <main class="section">
      <div class="section-header">
        <h1 class="section-title">Download Codiwi Desktop</h1>
        <p class="section-subtitle">Native 64-bit Windows desktop application powered by Evergreen WebView2.</p>
      </div>

      <div style="max-width:680px; margin:0 auto; background:var(--bg-surface); border:1px solid var(--border-subtle); border-radius:12px; padding:2.5rem; text-align:center;">
        <div style="width:64px; height:64px; border-radius:14px; background:rgba(56, 189, 248, 0.1); border:1px solid rgba(56, 189, 248, 0.3); display:inline-flex; align-items:center; justify-content:center; color:var(--accent-cyan); margin-bottom:1.5rem;">
          <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
        </div>
        <h2 style="font-size:1.6rem; font-weight:800; color:#fff; margin-bottom:0.5rem;">CodeSync for Windows (x64)</h2>
        <p style="font-size:0.95rem; color:var(--text-secondary); margin-bottom:1.75rem;">Version 1.2.0 • Standalone PE Installer with Zero Shell Window Flash</p>
        
        <div style="display:flex; justify-content:center; gap:1rem; margin-bottom:2rem;">
          <a href="/api/download/setup" class="btn btn-primary" style="padding:0.75rem 2rem; font-size:1rem;">
            ⚡ Download CodeSync-Setup.exe (0.05 MB)
          </a>
        </div>

        <div style="background:#090d16; border:1px solid var(--border-subtle); border-radius:8px; padding:1.25rem; text-align:left; font-family:var(--font-mono); font-size:0.8rem; margin-bottom:1.5rem;">
          <div style="color:var(--text-muted); margin-bottom:0.4rem;"># Silent Deployment (Enterprise / IT Admin)</div>
          <div style="color:var(--accent-cyan);">CodeSync-Setup.exe /s /target-dir:"C:\\Tools\\CodeSync"</div>
        </div>

        <div style="display:grid; grid-template-columns:1fr 1fr; gap:1rem; text-align:left; font-size:0.85rem; color:var(--text-secondary);">
          <div>
            <div style="font-weight:700; color:#fff; margin-bottom:0.25rem;">System Requirements</div>
            <div>Windows 10 / 11 64-bit<br/>Edge WebView2 Runtime (Evergreen)</div>
          </div>
          <div>
            <div style="font-weight:700; color:#fff; margin-bottom:0.25rem;">Signature Verification</div>
            <div>Authenticode Signed (SHA256)<br/>Tamper-resistant PE64 header</div>
          </div>
        </div>
      </div>
    </main>
    ${renderMarketingFooter()}
  `;
}

export function renderPricingPage(): string {
  return `
    ${renderMarketingNav('pricing')}
    <main class="section">
      <div class="section-header">
        <h1 class="section-title">Transparent Pricing Built for Teams</h1>
        <p class="section-subtitle">Predictable pricing with zero hidden surcharges. Free for open-source development.</p>
      </div>

      <div class="pricing-grid" style="margin-bottom:4rem;">
        <div class="pricing-card">
          <div class="plan-name">Community</div>
          <div class="plan-desc">For open-source and individual projects.</div>
          <div class="plan-price">$0</div>
          <div class="plan-period">Free forever</div>
          <ul class="plan-features">
            <li><span class="check-icon">✓</span> 3 active peer connections</li>
            <li><span class="check-icon">✓</span> Full CRDT conflict resolution</li>
            <li><span class="check-icon">✓</span> Unlimited local workspaces</li>
            <li><span class="check-icon">✓</span> Standard public relay network</li>
          </ul>
          <a href="/download" class="btn btn-outline" style="text-align:center; justify-content:center;">Get Started</a>
        </div>

        <div class="pricing-card featured">
          <div class="pricing-badge">RECOMMENDED</div>
          <div class="plan-name">Team</div>
          <div class="plan-desc">For distributed engineering organizations.</div>
          <div class="plan-price">$18</div>
          <div class="plan-period">per developer / month</div>
          <ul class="plan-features">
            <li><span class="check-icon">✓</span> Unlimited active collaborators</li>
            <li><span class="check-icon">✓</span> Low-latency global relay (&lt;20ms)</li>
            <li><span class="check-icon">✓</span> GitHub Enterprise repo sync</li>
            <li><span class="check-icon">✓</span> Centralized invitation revocation</li>
            <li><span class="check-icon">✓</span> Priority technical support</li>
          </ul>
          <a href="/login?plan=team" class="btn btn-primary" style="text-align:center; justify-content:center;">Start 14-Day Free Trial</a>
        </div>

        <div class="pricing-card">
          <div class="plan-name">Enterprise</div>
          <div class="plan-desc">For regulated and security-critical enterprises.</div>
          <div class="plan-price">Custom</div>
          <div class="plan-period">billed annually</div>
          <ul class="plan-features">
            <li><span class="check-icon">✓</span> On-premise self-hosted relay</li>
            <li><span class="check-icon">✓</span> SAML SSO / Okta / Azure AD</li>
            <li><span class="check-icon">✓</span> SOC2 compliance reports & audit logs</li>
            <li><span class="check-icon">✓</span> 99.99% uptime SLA</li>
          </ul>
          <a href="mailto:sales@codesync.dev" class="btn btn-outline" style="text-align:center; justify-content:center;">Contact Sales</a>
        </div>
      </div>
    </main>
    ${renderMarketingFooter()}
  `;
}

export function renderSecurityPage(): string {
  return `
    ${renderMarketingNav('security')}
    <main class="section">
      <div class="section-header">
        <h1 class="section-title">Enterprise Security & Threat Model</h1>
        <p class="section-subtitle">How CodeSync safeguards proprietary codebases, authentication tokens, and peer communications.</p>
      </div>

      <div style="display:flex; flex-direction:column; gap:2rem; max-width:840px; margin:0 auto;">
        <div class="feature-card">
          <div class="feature-title">🛡️ Zero Cloud Source Code Retention</div>
          <div class="feature-desc">Our cloud relay server acts purely as an ephemeral WebSocket forwarder for encrypted binary ChangeSets. No repository files, source trees, or git history are ever saved to disk or database stores in the cloud.</div>
        </div>

        <div class="feature-card">
          <div class="feature-title">🔑 Windows Credential Manager DPAPI Encryption</div>
          <div class="feature-desc">OAuth tokens and session keys are encrypted with Windows DPAPI (CryptProtectData). Even if local configuration files are inspected, credentials cannot be decrypted without the host user's Windows security context.</div>
        </div>

        <div class="feature-card">
          <div class="feature-title">🔒 Encrypted Transport (TLS 1.3)</div>
          <div class="feature-desc">All client-to-cloud and peer-to-peer relay communications are encrypted in transit using industry-standard TLS 1.3 with forward secrecy.</div>
        </div>

        <div class="feature-card">
          <div class="feature-title">📋 Least-Privilege OAuth Scopes</div>
          <div class="feature-desc">CodeSync requests only the minimal GitHub scopes necessary for repository listing and branch verification. We never request administrative organization permissions or unrestricted write access to billing.</div>
        </div>
      </div>
    </main>
    ${renderMarketingFooter()}
  `;
}

export function renderChangelogPage(): string {
  return `
    ${renderMarketingNav('changelog')}
    <main class="section">
      <div class="section-header">
        <h1 class="section-title">Changelog & Release Notes</h1>
        <p class="section-subtitle">Continuous updates and engineering enhancements to CodeSync.</p>
      </div>

      <div style="max-width:760px; margin:0 auto; display:flex; flex-direction:column; gap:2.5rem;">
        <div class="feature-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <span class="version-tag">v1.2.0</span>
              <span style="font-weight:700; color:#fff; font-size:1.15rem;">Evergreen WebView2 & Design System Elevation</span>
            </div>
            <span style="font-size:0.8rem; color:var(--text-muted);">November 2026</span>
          </div>
          <ul style="list-style:disc; padding-left:1.25rem; font-size:0.9rem; color:var(--text-secondary); line-height:1.7;">
            <li>Upgraded native application host to Microsoft Edge WebView2 Evergreen runtime.</li>
            <li>Created @codesync/ui design system with Inter & JetBrains Mono bundled locally.</li>
            <li>Added Windows System Tray NotifyIcon with background sync control.</li>
            <li>Implemented Command Palette (Ctrl+K) for instant keyboard navigation.</li>
            <li>Added conflict resolution audit panel with Lamport timestamp sequencing.</li>
            <li>Embedded high-resolution 256px multi-icon into PE executables.</li>
          </ul>
        </div>

        <div class="feature-card">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:0.75rem;">
            <div style="display:flex; align-items:center; gap:0.5rem;">
              <span class="version-tag">v1.1.0</span>
              <span style="font-weight:700; color:#fff; font-size:1.15rem;">GitHub OAuth & Native Directory Picker</span>
            </div>
            <span style="font-size:0.8rem; color:var(--text-muted);">October 2026</span>
          </div>
          <ul style="list-style:disc; padding-left:1.25rem; font-size:0.9rem; color:var(--text-secondary); line-height:1.7;">
            <li>Integrated real GitHub OAuth 2.0 flow with repository listing & creation.</li>
            <li>Native Windows folder selection dialog using shell folder browser.</li>
            <li>Cryptographic teammate invitation links with 24-hour expiration.</li>
          </ul>
        </div>
      </div>
    </main>
    ${renderMarketingFooter()}
  `;
}

export function renderDocsPage(): string {
  return `
    ${renderMarketingNav('docs')}
    <main class="section">
      <div class="section-header">
        <h1 class="section-title">CodeSync Technical Documentation</h1>
        <p class="section-subtitle">Architecture overview, local daemon APIs, and integration guide.</p>
      </div>

      <div style="display:grid; grid-template-columns:240px 1fr; gap:2.5rem; max-width:1040px; margin:0 auto;">
        <aside style="display:flex; flex-direction:column; gap:0.5rem; font-size:0.88rem;">
          <a href="#quickstart" style="color:var(--accent-cyan); font-weight:600;">Quickstart Guide</a>
          <a href="#architecture" style="color:var(--text-secondary);">CRDT Architecture</a>
          <a href="#daemon-api" style="color:var(--text-secondary);">Daemon REST API</a>
          <a href="#protocol" style="color:var(--text-secondary);">Wire Protocol</a>
        </aside>

        <div>
          <div id="quickstart" style="margin-bottom:3rem;">
            <h2 style="font-size:1.5rem; color:#fff; margin-bottom:0.75rem;">Quickstart Guide</h2>
            <p style="color:var(--text-secondary); margin-bottom:1rem; font-size:0.92rem;">Get up and running with CodeSync in less than 2 minutes:</p>
            <ol style="padding-left:1.25rem; color:var(--text-secondary); font-size:0.9rem; line-height:1.8;">
              <li>Download and run <code style="color:var(--accent-cyan); background:#0b111e; padding:0.15rem 0.4rem; border-radius:4px;">CodeSync-Setup.exe</code>.</li>
              <li>Sign in with your GitHub account to access your repositories.</li>
              <li>Select your local project folder containing the git repository.</li>
              <li>Generate an invitation link and share with your pairing partner.</li>
            </ol>
          </div>

          <div id="architecture" style="margin-bottom:3rem;">
            <h2 style="font-size:1.5rem; color:#fff; margin-bottom:0.75rem;">CRDT Synchronization Engine</h2>
            <p style="color:var(--text-secondary); font-size:0.92rem; line-height:1.6;">CodeSync utilizes a Conflict-free Replicated Data Type (CRDT) engine with deterministic Lamport timestamps. Concurrent changes to disparate files or disjoint line ranges are automatically merged without requiring git lock files or blocking the developer.</p>
          </div>

          <div id="daemon-api">
            <h2 style="font-size:1.5rem; color:#fff; margin-bottom:0.75rem;">Local Daemon API (127.0.0.1:7990)</h2>
            <div style="background:#0b111e; border:1px solid var(--border-subtle); border-radius:8px; padding:1.25rem; font-family:var(--font-mono); font-size:0.8rem; color:var(--text-secondary);">
              <div style="color:#fff; font-weight:700; margin-bottom:0.4rem;">GET /api/status</div>
              <div>Returns active workspace ID, watcher status, and connected peer list.</div>
            </div>
          </div>
        </div>
      </div>
    </main>
    ${renderMarketingFooter()}
  `;
}

export function renderAboutPage(): string {
  return `
    ${renderMarketingNav('about')}
    <main class="section">
      <div class="section-header">
        <h1 class="section-title">About CodeSync</h1>
        <p class="section-subtitle">Real-time collaboration tools designed by engineers, for engineers.</p>
      </div>

      <div style="max-width:760px; margin:0 auto; font-size:0.95rem; color:var(--text-secondary); line-height:1.7;">
        <h2 style="font-size:1.35rem; color:#fff; margin-bottom:0.75rem;">Our Mission</h2>
        <p style="margin-bottom:1.5rem;">Software engineering is inherently collaborative, yet developers are still forced to work in isolated silos, ping-ponging branches, resolving painful merge conflicts, or screen-sharing low-fps video calls. CodeSync bridges this divide by providing invisible, sub-20ms real-time filesystem synchronization with deterministic CRDT conflict prevention.</p>

        <h2 style="font-size:1.35rem; color:#fff; margin-bottom:0.75rem;">Core Engineering Principles</h2>
        <ul style="list-style:disc; padding-left:1.25rem; margin-bottom:2rem;">
          <li><strong>Honest Metrics:</strong> We report empirical benchmarks and measurements, never fabricated customer logos or simulated reviews.</li>
          <li><strong>Zero Telemetry Spyware:</strong> We never capture, parse, or transmit keystrokes or source code to cloud databases.</li>
          <li><strong>Native Speed:</strong> Compiled PE executables with minimal memory footprints and instant launch times.</li>
        </ul>
      </div>
    </main>
    ${renderMarketingFooter()}
  `;
}
