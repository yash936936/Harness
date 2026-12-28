import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createHistoryRouter, routeFromPath, type RouteDefinition } from '../app/web/routing';
const routes: RouteDefinition[] = [
  { id: 'overview', path: '/' }, { id: 'setup', path: '/setup' }, { id: 'tasks', path: '/tasks' },
  { id: 'approvals', path: '/approvals' }, { id: 'projects', path: '/projects' }, { id: 'sessions', path: '/sessions' },
  { id: 'memory', path: '/memory' }, { id: 'workspaces', path: '/workspaces' }, { id: 'tools', path: '/tools' },
  { id: 'evaluation', path: '/evaluation' }, { id: 'settings', path: '/settings' },
];
describe('web UI route foundation', () => {
  it.each(routes)('resolves direct route $path', (route) => { expect(routeFromPath(route.path, routes)).toBe(route.id); });
  it('keeps unknown paths on the not-found route', () => {
    expect(routeFromPath('/not-a-real-route', routes)).toBe('not-found');
    expect(routeFromPath('/tasks/extra', routes)).toBe('not-found');
  });
  it('pushes known navigation and rejects unknown destinations', () => {
    const pushState = vi.fn(), onRoute = vi.fn();
    const router = createHistoryRouter(routes, { pushState }, { pathname: '/' }, onRoute);
    expect(router.navigate('tasks')).toBe(true);
    expect(pushState).toHaveBeenCalledWith({}, '', '/tasks');
    expect(onRoute).toHaveBeenCalledWith('tasks');
    expect(router.navigate('missing')).toBe(false);
    expect(pushState).toHaveBeenCalledTimes(1);
  });
  it('synchronizes back/forward and direct-refresh locations', () => {
    let pathname = '/tasks';
    const onRoute = vi.fn();
    const router = createHistoryRouter(routes, { pushState: vi.fn() }, { get pathname() { return pathname; } }, onRoute);
    router.syncFromLocation(); expect(onRoute).toHaveBeenLastCalledWith('tasks');
    pathname = '/sessions'; router.syncFromLocation(); expect(onRoute).toHaveBeenLastCalledWith('sessions');
    pathname = '/unknown-after-refresh'; router.syncFromLocation(); expect(onRoute).toHaveBeenLastCalledWith('not-found');
  });
});
describe('web UI accessibility and responsive contracts', () => {
  const main = readFileSync(new URL('../app/web/main.ts', import.meta.url), 'utf8');
  const styles = readFileSync(new URL('../app/web/style.css', import.meta.url), 'utf8');
  const html = readFileSync(new URL('../app/web/index.html', import.meta.url), 'utf8');
  const favicon = readFileSync(new URL('../app/web/public/favicon.svg', import.meta.url), 'utf8');
  it('provides a skip link, a main landmark, and a live health status', () => {
    expect(main).toContain('class="skip-link" href="#main-content"');
    expect(main).toContain('<main id="main-content" class="main" tabindex="-1">');
    expect(main).toContain('role="status" aria-live="polite" aria-atomic="true"');
    expect(main).toContain('<button class="mobile-nav-toggle" type="button" aria-controls="main-navigation" aria-expanded="false">Menu</button>');
    expect(main).toContain('<nav id="main-navigation" data-open="false" aria-label="Main navigation">');
  });
  it('uses concise navigation and removes decorative status icons', () => {
    expect(main).not.toContain('item.icon');
    expect(main).not.toContain('notice-mark');
    expect(main).not.toContain('empty-icon');
  });
  it('includes a favicon and route-specific page titles', () => {
    expect(html).toContain('href="/favicon.svg"');
    expect(favicon).toContain('<svg');
    expect(main).toContain('document.title = `${title} · Harness`');
  });
  it('keeps the overview focused on one live runtime instead of decorative dashboard cards', () => {
    expect(main).toContain('runtime-summary');
    expect(main).toContain('ACTIVE RUNTIME');
    expect(main.slice(main.indexOf('function renderOverview'), main.indexOf('function renderUnavailable'))).not.toContain('metric-grid');
    expect(main.slice(main.indexOf('function renderOverview'), main.indexOf('function renderUnavailable'))).not.toContain('service-grid');
    expect(main.slice(main.indexOf('function renderOverview'), main.indexOf('function renderUnavailable'))).not.toContain('service-icon');
  });
  it('shows local security boundaries without claiming hosted account controls', () => {
    expect(main).toContain('Local server protections');
    expect(main).toContain('Same-origin bootstrap and process token on all other API routes; same-origin mutation checks');
    expect(main).toContain('not account authentication or tenant isolation');
    expect(main).toContain('multi-tenant row-level security');
  });
  it('keeps tables within the viewport on narrow screens', () => {
    expect(styles).toContain('.data-table { width: 100%; min-width: 0; table-layout: fixed; }');
    expect(styles).toContain('.table-scroll { overflow-x: hidden; }');
    expect(styles).not.toContain('.data-table { min-width: 560px; }');
  });
  it('uses one soft lighting source and short motion with reduced-motion fallback', () => {
    expect(styles).toContain('radial-gradient(ellipse 58% 44% at 12% 0%');
    expect(styles).toContain('transition: transform 120ms ease');
    expect(styles).toContain('animation: none !important');
  });
  it('keeps visible keyboard focus and reduced-motion support', () => {
    expect(styles).toContain(':focus-visible');
    expect(styles).toContain('@media (prefers-reduced-motion: reduce)');
  });
  it('skips unchanged polling renders and ignores background-page refreshes', () => {
    expect(main).toContain("function renderIfChanged(route: string, before: string, after: string): void");
    expect(main).toContain("if (current === route && before !== after) render()");
    for (const route of ['tasks', 'approvals', 'sessions', 'workspaces']) {
      expect(main).toContain(`renderIfChanged('${route}', before, after)`);
    }
    const taskRefresh = main.slice(main.indexOf('async function refreshTasks'), main.indexOf('async function selectTask'));
    const approvalRefresh = main.slice(main.indexOf('async function refreshApprovals'), main.indexOf('async function loadApprovalHistory'));
    const sessionRefresh = main.slice(main.indexOf('async function refreshSessions'), main.indexOf('async function selectSession'));
    const workspaceRefresh = main.slice(main.indexOf('async function refreshWorkspaces'), main.indexOf('async function selectWorkspace'));
    expect(taskRefresh).not.toContain('taskLoading = false\n    render()');
    expect(approvalRefresh).not.toContain('approvalLoading = false\n    render()');
    expect(sessionRefresh).not.toContain('sessionLoading = false\n    render()');
    expect(workspaceRefresh).not.toContain('finally {\n    render()');
  });
  it('loads direct routes, navigation, and history through one route-entry path', () => {
    expect(main).toContain('function enterRoute(id: string): void')
    expect(main).toContain('createHistoryRouter(nav, history, location, enterRoute)')
    expect(main).toContain('enterRoute(current)')
    const routeEntry = main.slice(main.indexOf('function enterRoute'), main.indexOf('function escapeHtml'))
    for (const route of ['projects', 'workspaces', 'evaluation']) expect(routeEntry).toContain(`if (id === '${route}')`)
  })
  it('keeps task timelines scoped to the selected task and polls empty timelines', () => {
    expect(main).toContain('let taskEventsTaskId: string | undefined')
    expect(main).toContain('if (taskEventsTaskId !== selectedId)')
    expect(main).toContain('if (!taskEvents?.length)')
    expect(main).toContain('taskEventsTaskId = undefined')
  })
  it('preserves task form drafts and errors across background polling renders', () => {
    expect(main).toContain("taskPromptDraft = (event.currentTarget as HTMLTextAreaElement).value")
    expect(main).toContain("taskProviderDraft = (event.currentTarget as HTMLSelectElement).value")
    expect(main).toContain('${escapeHtml(taskPromptDraft)}')
    const refresh = main.slice(main.indexOf('async function refreshTasks'), main.indexOf('async function selectTask'))
    expect(refresh).not.toContain("taskError = ''")
  })
  it('uses a collapsible mobile menu without horizontal navigation scrolling', () => {  it('uses a collapsible mobile menu without horizontal navigation scrolling', () => {
    expect(main).toContain('mobileNavigation.dataset.open = String(!expanded)');
    expect(main).toContain("mobileNavToggle.setAttribute('aria-expanded', String(!expanded))");
    expect(styles).toContain('.sidebar nav[data-open="false"] { display: none; }');
    expect(styles).toContain('.sidebar nav[data-open="true"] { display: flex; }');
    expect(styles).toContain('flex-direction: column');
    expect(styles).toContain('@media (max-width: 720px)');
  });
});
