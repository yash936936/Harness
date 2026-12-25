import './style.css'
import { createHistoryRouter, routeFromPath } from './routing'

type HealthState = 'checking' | 'reachable' | 'offline' | 'http-error' | 'invalid-response';

const nav = [
  { id: 'overview', label: 'Overview', icon: '◫', path: '/' },
  { id: 'setup', label: 'Setup', icon: '⚙', path: '/setup' },
  { id: 'tasks', label: 'Tasks', icon: '⌘', path: '/tasks' },
  { id: 'approvals', label: 'Approvals', icon: '◷', path: '/approvals' },
  { id: 'projects', label: 'Projects', icon: '▤', path: '/projects' },
  { id: 'sessions', label: 'Sessions', icon: '≋', path: '/sessions' },
  { id: 'memory', label: 'Memory', icon: '◇', path: '/memory' },
  { id: 'workspaces', label: 'Workspaces', icon: '▦', path: '/workspaces' },
  { id: 'tools', label: 'Tools', icon: '⌁', path: '/tools' },
  { id: 'evaluation', label: 'Evaluation', icon: '⌗', path: '/evaluation' },
  { id: 'settings', label: 'Settings', icon: '⚑', path: '/settings' },
] as const;

const descriptions: Record<string, string> = {
  setup: 'Connect a model provider and review project consent.',
  tasks: 'Create coding tasks and follow their execution.',
  approvals: 'Review operations that require your decision.',
  projects: 'Inspect the active project and search its contents.',
  sessions: 'Browse session history and inspect event timelines.',
  memory: 'Explore episodic, hot, and semantic memory.',
  workspaces: 'Inspect remote workspace lifecycle and snapshots.',
  tools: 'See the tools registered by the active profile.',
  evaluation: 'Review evaluation runs and provenance evidence.',
  settings: 'Manage provider settings, budgets, consent, and diagnostics.',
};

const proposedEndpoints: Record<string, string> = {
  setup: 'Provider setup API not implemented',
  tasks: 'Task API not implemented',
  approvals: 'Approval decision API not implemented',
  projects: 'Project API not implemented',
  sessions: 'Session API not implemented',
  memory: 'Memory API not implemented',
  workspaces: 'Workspace API not implemented',
  tools: 'Tool catalog API not implemented',
  evaluation: 'Evaluation API not implemented',
  settings: 'Diagnostics API not implemented',
};

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Harness UI root element was not found');

let health: HealthState = 'checking';
let healthDetail = 'Checking the local API.';
let current = routeFromPath(location.pathname, nav);
const router = createHistoryRouter(nav, history, location, (id) => {
  current = id;
  render();
});

function routeFromPath(path: string): string {
  return nav.find((item) => item.path === path)?.id ?? 'not-found';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char] ?? char);
}

function statusLabel(): string {
  switch (health) {
    case 'checking': return 'Checking API';
    case 'reachable': return 'API responds';
    case 'http-error': return 'API error';
    case 'invalid-response': return 'Invalid API response';
    case 'offline': return 'API unreachable';
  }
}

function renderOverview(): string {
  const items = [
    ['Runtime endpoint', 'Confirms only that the local health endpoint responds.', 'health'],
    ['Capabilities', 'Not available until active-profile discovery is implemented.', 'capabilities'],
    ['Provider state', 'Not available until provider status is exposed by the API.', 'providers'],
    ['Session history', 'Not available until bounded session routes are implemented.', 'sessions'],
  ];
  return `
    <section class="welcome hero-statement">
      <div><p class="eyebrow">HARNESS / LOCAL AGENT PLATFORM</p><h2><span class="statement-lead">A governed workspace</span> <span class="statement-copy">for building with agents.</span></h2><p class="hero-description">A local view of the active Harness process. Inspect runtime status and integration boundaries without simulated service data.</p></div>
      <span class="hero-index">01 <i>/</i> 11</span>
    </section>
    <section class="metric-grid">
      <article class="metric"><span class="metric-label">Local API</span><strong>${health === 'reachable' ? 'Responding' : health === 'checking' ? 'Checking' : 'Unavailable'}</strong><small>${escapeHtml(healthDetail)}</small></article>
      <article class="metric"><span class="metric-label">Tasks</span><strong>Not connected</strong><small>Task API not implemented</small></article>
      <article class="metric"><span class="metric-label">Approvals</span><strong>Not connected</strong><small>Approval API not implemented</small></article>
      <article class="metric"><span class="metric-label">Sessions</span><strong>Not connected</strong><small>Session API not implemented</small></article>
    </section>
    <section class="section-heading"><div><p class="eyebrow">01 / INTEGRATION STATUS</p><h3>Runtime surfaces</h3></div><span class="subtle">No simulated service data</span></section>
    <section class="service-grid">
      ${items.map(([name, detail, endpoint]) => `<article class="service-card"><div class="service-top"><span class="service-icon">◇</span><span class="service-state">${endpoint === 'health' && health === 'reachable' ? 'Endpoint responds' : 'Not wired'}</span></div><h4>${name}</h4><p>${detail}</p><code>GET /api/v1/${endpoint}</code></article>`).join('')}
    </section>
    <section class="notice"><span class="notice-mark">i</span><div><strong>Integration is in progress</strong><p>The health endpoint does not prove that providers, tasks, approvals, sessions, memory, tools, or workspaces are available. Those surfaces remain disabled until their API handlers are connected to the active Harness profile.</p></div></section>`;
}

function renderUnavailable(id: string): string {
  const selected = nav.find((item) => item.id === id);
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / ${escapeHtml(id.toUpperCase())}</p><h2>${escapeHtml(selected?.label ?? 'Page')}</h2><p class="muted">${escapeHtml(descriptions[id] ?? '')}</p></section>
    <section class="empty-state"><div class="empty-icon">⌁</div><h3>This feature is not available yet</h3><p>${escapeHtml(proposedEndpoints[id] ?? 'This route is not part of the Harness UI.')}. The page will become interactive only after its server contract, authorization, service wiring, and tests are complete.</p><span class="pill">Not implemented</span></section>`;
}

function renderNotFound(): string {
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / ROUTE</p><h2>Page not found</h2><p class="muted">This URL does not match a Harness UI route.</p></section>
    <section class="empty-state"><div class="empty-icon">?</div><h3>Unknown route</h3><p>The requested path was not silently redirected to Overview.</p><a class="primary-link" href="/" data-route="overview">Go to Overview</a></section>`;
}

function render(): void {
  const selected = nav.find((item) => item.id === current);
  const title = selected?.label ?? 'Not found';
  const content = current === 'overview' ? renderOverview()
    : current === 'not-found' ? renderNotFound()
    : renderUnavailable(current);
  app!.innerHTML = `
    <a class="skip-link" href="#main-content">Skip to content</a>
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="/" data-route="overview"><span class="brand-mark">H</span><span>Harness<small>LOCAL AGENT PLATFORM</small></span></a>
        <nav aria-label="Main navigation">
          <p class="nav-caption">BUILD</p>
          ${nav.slice(0, 5).map((item) => navLink(item)).join('')}
          <p class="nav-caption">OBSERVE</p>
          ${nav.slice(5, 10).map((item) => navLink(item)).join('')}
          <p class="nav-caption">CONFIGURE</p>
          ${nav.slice(10).map((item) => navLink(item)).join('')}
        </nav>
        <div class="sidebar-bottom"><div class="runtime-card"><span class="runtime-indicator ${health}"></span><div><strong>Local runtime</strong><small>${statusLabel()}</small></div></div></div>
      </aside>
      <main id="main-content" class="main" tabindex="-1">
        <h1 class="sr-only">${escapeHtml(title)}</h1>
        <header class="topbar"><div class="breadcrumb"><span>Harness</span><span aria-hidden="true">/</span><strong>${escapeHtml(title)}</strong></div><div class="top-actions"><span class="connection" role="status" aria-live="polite" aria-atomic="true"><i class="${health}" aria-hidden="true"></i>${statusLabel()}</span></div></header>
        <div class="content">${content}</div>
        <footer><span>Harness · local-first agent runtime</span><span>Feature integration pending</span></footer>
      </main>
    </div>`;
  app!.querySelectorAll<HTMLElement>('[data-route]').forEach((element) => {
    element.addEventListener('click', (event) => {
      if (event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return;
      event.preventDefault();
      const target = element.dataset.route;
      if (target) router.navigate(target);
    });
  });
}

function navLink(item: typeof nav[number]): string {
  const active = current === item.id;
  return `<a class="nav-link ${active ? 'active' : ''}" href="${item.path}" data-route="${item.id}"${active ? ' aria-current="page"' : ''}><span class="nav-icon" aria-hidden="true">${item.icon}</span><span>${item.label}</span></a>`;
}

async function checkHealth(): Promise<void> {
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch('/api/v1/health', {
      headers: { Accept: 'application/json' },
      credentials: 'same-origin',
      signal: controller.signal,
    });
    if (!response.ok) {
      health = 'http-error';
      healthDetail = `Health endpoint returned HTTP ${response.status}.`;
    } else {
      const data: unknown = await response.json();
      if (!data || typeof data !== 'object' || !('status' in data) || typeof data.status !== 'string') {
        health = 'invalid-response';
        healthDetail = 'Health endpoint returned an unexpected response.';
      } else {
        health = 'reachable';
        healthDetail = 'The health endpoint responded. Feature availability is not implied.';
      }
    }
  } catch (error) {
    health = 'offline';
    healthDetail = error instanceof DOMException && error.name === 'AbortError'
      ? 'Health request timed out after 5 seconds.'
      : 'The local health endpoint could not be reached.';
  } finally {
    window.clearTimeout(timeout);
    render();
  }
}

window.addEventListener('popstate', () => router.syncFromLocation());

render();
void checkHealth();
