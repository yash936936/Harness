import './style.css'

type HealthState = 'checking' | 'online' | 'offline';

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
  overview: 'A live view of your local Harness runtime.',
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

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Harness UI root element was not found');

let health: HealthState = 'checking';
let current = routeFromPath(location.pathname);

function routeFromPath(path: string): string {
  const found = nav.find((item) => item.path === path);
  return found?.id ?? 'overview';
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  })[char] ?? char);
}

function statusLabel(): string {
  if (health === 'online') return 'API connected';
  if (health === 'checking') return 'Checking local API';
  return 'API not connected';
}

function renderOverview(): string {
  const items = [
    ['Runtime', 'Health and process status', 'health'],
    ['Capabilities', 'Features actually enabled by the active profile', 'capabilities'],
    ['Provider', 'Configured model provider and connection state', 'providers'],
    ['Sessions', 'Recent persisted agent sessions', 'sessions'],
  ];
  return `
    <section class="welcome">
      <div><p class="eyebrow">LOCAL CONTROL ROOM</p><h2>Good to have you here.</h2><p class="muted">Your Harness runtime, projects, and agent activity in one place.</p></div>
      <a class="primary-link" href="/tasks" data-route="tasks">Create a task <span>↗</span></a>
    </section>
    <section class="metric-grid">
      <article class="metric"><span class="metric-label">Runtime</span><strong>${health === 'online' ? 'Connected' : health === 'checking' ? 'Checking' : 'Offline'}</strong><small>Local API status</small></article>
      <article class="metric"><span class="metric-label">Active tasks</span><strong>—</strong><small>Waiting for task API</small></article>
      <article class="metric"><span class="metric-label">Pending approvals</span><strong>—</strong><small>Waiting for approval API</small></article>
      <article class="metric"><span class="metric-label">Sessions</span><strong>—</strong><small>Waiting for session API</small></article>
    </section>
    <section class="section-heading"><div><p class="eyebrow">RUNTIME SURFACES</p><h3>Harness services</h3></div><span class="subtle">Live data only</span></section>
    <section class="service-grid">
      ${items.map(([name, detail, endpoint]) => `<article class="service-card"><div class="service-top"><span class="service-icon">◇</span><span class="service-state">${health === 'online' ? 'Available' : 'Not connected'}</span></div><h4>${name}</h4><p>${detail}</p><code>GET /api/v1/${endpoint}</code></article>`).join('')}
    </section>
    <section class="notice"><span class="notice-mark">i</span><div><strong>Backend integration is not installed yet</strong><p>This UI foundation does not invent runtime data. The local API server and endpoint handlers must be implemented before tasks, approvals, sessions, and provider state become interactive.</p></div></section>`;
}

function renderUnavailable(id: string): string {
  const endpoint = ({
    setup: 'POST /api/v1/setup/provider-test',
    tasks: 'POST /api/v1/tasks',
    approvals: 'POST /api/v1/approvals/:approvalId/decision',
    projects: 'GET /api/v1/projects',
    sessions: 'GET /api/v1/sessions',
    memory: 'GET /api/v1/memory/episodes',
    workspaces: 'GET /api/v1/workspaces',
    tools: 'GET /api/v1/tools',
    evaluation: 'GET /api/v1/evaluations',
    settings: 'GET /api/v1/doctor',
  } as Record<string, string>)[id] ?? 'GET /api/v1/capabilities';
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / ${escapeHtml(id.toUpperCase())}</p><h2>${escapeHtml(nav.find((item) => item.id === id)?.label ?? 'Page')}</h2><p class="muted">${escapeHtml(descriptions[id] ?? '')}</p></section>
    <section class="empty-state"><div class="empty-icon">⌁</div><h3>This surface is not connected yet</h3><p>The current repository exposes in-process services and CLI commands, not an HTTP endpoint for this page. The UI will show live data only after the matching API handler is implemented and wired to the active Harness profile.</p><code>${escapeHtml(endpoint)}</code><span class="pill">Integration pending</span></section>`;
}

function render(): void {
  const selected = nav.find((item) => item.id === current) ?? nav[0];
  app!.innerHTML = `
    <div class="shell">
      <aside class="sidebar">
        <a class="brand" href="/" data-route="overview"><span class="brand-mark">H</span><span>Harness<small>LOCAL AGENT PLATFORM</small></span></a>
        <div class="workspace-label">WORKSPACE <span>⌄</span></div>
        <div class="workspace"><span class="workspace-dot"></span><span><strong>Local project</strong><small>Current directory</small></span><span class="more">···</span></div>
        <nav aria-label="Main navigation">
          <p class="nav-caption">BUILD</p>
          ${nav.slice(0, 5).map((item) => navLink(item)).join('')}
          <p class="nav-caption">OBSERVE</p>
          ${nav.slice(5, 10).map((item) => navLink(item)).join('')}
          <p class="nav-caption">CONFIGURE</p>
          ${nav.slice(10).map((item) => navLink(item)).join('')}
        </nav>
        <div class="sidebar-bottom"><div class="runtime-card"><span class="runtime-indicator ${health}"></span><div><strong>Local runtime</strong><small>${statusLabel()}</small></div><span class="runtime-menu">···</span></div><div class="user-row"><div class="avatar">Y</div><div><strong>Developer</strong><small>Local session</small></div><span class="more">⌄</span></div></div>
      </aside>
      <main class="main">
        <header class="topbar"><div class="breadcrumb"><span>Harness</span><span>/</span><strong>${escapeHtml(selected.label)}</strong></div><div class="top-actions"><span class="connection"><i class="${health}"></i>${statusLabel()}</span><button class="icon-button" aria-label="Notifications">♧</button><button class="help-button">Help</button></div></header>
        <div class="content">${current === 'overview' ? renderOverview() : renderUnavailable(current)}</div>
        <footer><span>Harness · local-first agent runtime</span><span>UI foundation · API integration pending</span></footer>
      </main>
    </div>`;
  app!.querySelectorAll<HTMLElement>('[data-route]').forEach((element) => {
    element.addEventListener('click', (event) => {
      event.preventDefault();
      const target = element.dataset.route;
      if (!target) return;
      current = target;
      history.pushState({}, '', nav.find((item) => item.id === target)?.path ?? '/');
      render();
    });
  });
}

function navLink(item: typeof nav[number]): string {
  return `<a class="nav-link ${current === item.id ? 'active' : ''}" href="${item.path}" data-route="${item.id}"><span class="nav-icon">${item.icon}</span><span>${item.label}</span>${item.id === 'approvals' ? '<span class="nav-count">—</span>' : ''}</a>`;
}

async function checkHealth(): Promise<void> {
  try {
    const response = await fetch('/api/v1/health', { headers: { Accept: 'application/json' }, credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Health endpoint returned ${response.status}`);
    const data: unknown = await response.json();
    if (!data || typeof data !== 'object' || !('status' in data)) throw new Error('Invalid health response');
    health = 'online';
  } catch {
    health = 'offline';
  }
  render();
}

window.addEventListener('popstate', () => {
  current = routeFromPath(location.pathname);
  render();
});

render();
void checkHealth();
