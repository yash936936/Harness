import './style.css'
import { createHistoryRouter, routeFromPath } from './routing'
import { createChat, type Chat } from './chat'
import { createSettingsDialog } from './settings-dialog'
import { renderGuide } from './guide'
import { createSkillsPanel } from './skills-panel'
import { applyTheme, loadTheme } from './theme'
import { createSettingsPanel } from './settings-panel'
import { createLocalSetup } from './local-setup'
import { ApiClientError, createApiClient, type BudgetSnapshot, type CapabilitySnapshot, type DoctorSnapshot, type EgressSnapshot, type ProviderSetupStatus, type ProviderTestResponse, type ToolActivityEntry, type ToolSummary, type MemoryEpisodeItem, type MemoryCompactionSnapshot, type TaskRecord, type TaskTimelineEvent, type ApprovalItem, type ApprovalHistoryItem, type IndexedSession, type SessionEvent, type CurrentProject, type ProjectContent, type ProjectSearchResult, type WorkspaceSession, type WorkspaceSnapshotSummary, type EvaluationReadiness } from './api'

type HealthState = 'checking' | 'reachable' | 'offline' | 'http-error' | 'invalid-response';

const nav = [
  { id: 'chat', label: 'Chat', path: '/' },
  { id: 'overview', label: 'Overview', path: '/overview' },
  { id: 'setup', label: 'Setup', path: '/setup' },
  { id: 'guide', label: 'Install & guide', path: '/guide' },
  { id: 'skills', label: 'Skills & commands', path: '/skills' },
  { id: 'tasks', label: 'Tasks', path: '/tasks' },
  { id: 'approvals', label: 'Approvals', path: '/approvals' },
  { id: 'projects', label: 'Projects', path: '/projects' },
  { id: 'sessions', label: 'Sessions', path: '/sessions' },
  { id: 'memory', label: 'Memory', path: '/memory' },
  { id: 'workspaces', label: 'Workspaces', path: '/workspaces' },
  { id: 'tools', label: 'Tools', path: '/tools' },
  { id: 'evaluation', label: 'Evaluation', path: '/evaluation' },
  { id: 'settings', label: 'Settings', path: '/settings' },
] as const;

const descriptions: Record<string, string> = {
  guide: 'Install Harness and learn to use it.',
  skills: 'Add guidance and saved prompts.',
  chat: 'Work with Harness in one conversation.',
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
  setup: 'Provider setup and consent controls are available below.',
  tasks: 'Task API is not exposed by the active profile',
  approvals: 'Approval inbox is not exposed by the active profile',
  projects: 'Project retrieval is unavailable in the active profile',
  sessions: 'Session catalog is unavailable in the active profile',
  memory: 'Memory API not implemented',
  workspaces: 'Workspace metadata is unavailable in the active profile',
  tools: 'The read-only tool catalog is available; tool execution is disabled.',
  evaluation: 'Evaluation readiness is unavailable in the active profile',
  settings: 'Settings mutations are not implemented; read-only diagnostics are shown on Overview.',
};

const app = document.querySelector<HTMLDivElement>('#app');
if (!app) throw new Error('Harness UI root element was not found');

let health: HealthState = 'checking';
let healthDetail = 'Checking the local API.'
let capabilities: CapabilitySnapshot | undefined
let providers: string[] | undefined
let tools: ToolSummary[] | undefined
let toolActivity: ToolActivityEntry[] | undefined
let egress: EgressSnapshot | undefined
let budgets: BudgetSnapshot | undefined
let doctor: DoctorSnapshot | undefined
let providerSetup: ProviderSetupStatus | undefined
let modelPoolSnapshot: Record<string, unknown> | undefined
let modelPoolTest: Record<string, unknown> | undefined
let modelPoolMessage = ''
let externalMemoryStatus: Record<string, unknown> | undefined
let externalMemoryTest: Record<string, unknown> | undefined
let externalMemoryMessage = ''
let providerTest: ProviderTestResponse | undefined
let providerSetupMessage = ''
let memoryEpisodes: MemoryEpisodeItem[] | undefined
let memoryNextCursor: string | undefined
let memoryFilters: { sessionId?: string; agentId?: string; task?: string; outcome?: 'done' | 'max_steps' | 'error'; from?: string; to?: string } = {}
let memoryCompaction: MemoryCompactionSnapshot | undefined
let memoryLoading = false
let memoryError = ''
let tasks: TaskRecord[] | undefined
let taskNextCursor: string | undefined
let taskSelected: TaskRecord | undefined
let taskEvents: TaskTimelineEvent[] | undefined
let taskEventsNextAfterSeq: number | undefined
let taskEventsTaskId: string | undefined
const taskDiffViews: Record<string, { loading: boolean; loaded: boolean; content?: string; sha256?: string; error?: string }> = {}
let taskPromptDraft = ''
let taskProviderDraft = ''
let taskLoading = false
let taskSubmitting = false
let taskError = ''
let taskMessage = ''
let taskSubmissionKey = crypto.randomUUID()
let taskPollTimer: number | undefined
let approvalPollTimer: number | undefined
let approvalBadgePollTimer: number | undefined
let approvals: ApprovalItem[] | undefined
let pendingApprovalCount = 0
let approvalSnapshot: { id: string; content: string; loading: boolean; loaded: boolean; sha256?: string; error?: string } | undefined
let approvalHistory: ApprovalHistoryItem[] | undefined
let approvalHistoryNextCursor: string | undefined
let approvalNextCursor: string | undefined
let approvalLoading = false
let approvalError = ''
let approvalMessage = ''
let approvalSubmittingId: string | undefined
let taskCancelling = false
let taskRevertMessage: { id: string; text: string } | undefined
let sessions: IndexedSession[] | undefined
let sessionNextCursor: string | undefined
let sessionSelected: IndexedSession | undefined
let sessionEvents: SessionEvent[] | undefined
let sessionEventsNextAfterSeq: number | undefined
let sessionEventsTruncatedBeforeSeq: number | undefined
let sessionLoading = false
let sessionError = ''
let sessionMessage = ''
let sessionPollTimer: number | undefined
let taskSessionId: string | undefined
let currentProject: CurrentProject | undefined
let projectFiles: ProjectContent | undefined
let projectSearch: ProjectSearchResult | undefined
let projectLoading = false
let projectError = ''
let workspaces: WorkspaceSession[] | undefined
let workspaceSelected: WorkspaceSession | undefined
let workspaceSnapshots: WorkspaceSnapshotSummary[] | undefined
let workspaceError = ''
let workspacePollTimer: number | undefined
let evaluationReadiness: EvaluationReadiness | undefined
let evaluationError = ''
const api = createApiClient();
// Built once and re-attached on each render, so the conversation and draft survive navigation.
let chat: Chat | undefined
let theme = loadTheme()
let skillsPanel: HTMLElement | undefined
let refreshedRoute: string | undefined
let settingsDialog: { open(): void } | undefined
const hosted = !['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)
let localSetup: HTMLElement | undefined
let settingsPanel: HTMLElement | undefined
let current = routeFromPath(location.pathname, nav);
function enterRoute(id: string): void {
  current = id;
  render();
  if (id === 'memory') void refreshMemory();
  if (id === 'settings') void refreshExternalMemory();
  if (id !== 'tasks' && taskPollTimer !== undefined) { window.clearTimeout(taskPollTimer); taskPollTimer = undefined; }
  if (id !== 'approvals' && approvalPollTimer !== undefined) { window.clearTimeout(approvalPollTimer); approvalPollTimer = undefined; }
  if (id === 'approvals' && approvalBadgePollTimer !== undefined) { window.clearTimeout(approvalBadgePollTimer); approvalBadgePollTimer = undefined; }
  if (id !== 'sessions' && sessionPollTimer !== undefined) { window.clearTimeout(sessionPollTimer); sessionPollTimer = undefined; }
  if (id !== 'workspaces' && workspacePollTimer !== undefined) { window.clearTimeout(workspacePollTimer); workspacePollTimer = undefined; }
  if (id === 'tasks') void refreshTasks();
  if (id === 'approvals') void refreshApprovals();
  else void refreshApprovalBadge();
  if (id === 'sessions') void refreshSessions();
  if (id === 'projects') void refreshProject();
  if (id === 'workspaces') void refreshWorkspaces();
  if (id === 'evaluation') void refreshEvaluation();
  if (id === 'settings') void checkHealth();
}
const router = createHistoryRouter(nav, history, location, enterRoute);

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
  const apiStatus = health === 'reachable' ? 'Responding' : health === 'checking' ? 'Checking' : 'Unavailable'
  const profile = capabilities?.profile ?? 'Not available'
  const taskAction = capabilities?.routes.tasks
    ? '<a class="button button-primary" href="/tasks" data-route="tasks">Open tasks</a>'
    : '<span class="muted">Task API is not exposed by the active profile.</span>'
  const hasProvider = Boolean(providerSetup?.provider || providers?.length)
  return `
    <section class="page-intro runtime-intro">
      <p class="eyebrow">HARNESS / LOCAL RUNTIME</p>
      <h2>Build with agents. Keep control.</h2>
      <p class="muted">A local control surface for governed agent work. Tasks, approvals, project access, and provider consent stay inside the Harness process.</p>
    </section>
    <section class="runtime-summary" aria-labelledby="runtime-heading">
      <div class="runtime-summary-head">
        <div><p class="eyebrow">ACTIVE RUNTIME</p><h3 id="runtime-heading">Harness</h3></div>
        <span class="pill">${escapeHtml(apiStatus)}</span>
      </div>
      <p class="runtime-summary-detail">${escapeHtml(healthDetail)}</p>
      <dl class="runtime-facts">
        <div><dt>Profile</dt><dd>${escapeHtml(profile)}</dd></div>
        <div><dt>Provider</dt><dd>${escapeHtml(providerSetup?.provider ?? providers?.[0] ?? 'Not configured')}</dd></div>
        <div><dt>Task execution</dt><dd>${!capabilities?.routes.tasks ? 'Not exposed' : hasProvider ? 'Ready' : 'Needs a provider'}</dd></div>
      </dl>
      <div class="runtime-actions">${taskAction}<a class="button button-secondary" href="/setup" data-route="setup">Provider setup</a></div>
    </section>
    ${hasProvider ? '' : `<section class="runtime-summary getting-started" aria-labelledby="start-heading">
      <h3 id="start-heading">Getting started</h3>
      <ol>
        <li><a href="/setup" data-route="setup">Set up a provider</a>: test your key, then grant both consents.</li>
        <li><a href="/" data-route="chat">Start a chat</a>. It can read and write files in this project.</li>
      </ol>
    </section>`}`
}

function renderUnavailable(id: string): string {
  const selected = nav.find((item) => item.id === id);
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / ${escapeHtml(id.toUpperCase())}</p><h2>${escapeHtml(selected?.label ?? 'Page')}</h2><p class="muted">${escapeHtml(descriptions[id] ?? '')}</p></section>
    <section class="empty-state"><h3>This feature is not available yet</h3><p>${escapeHtml(proposedEndpoints[id] ?? 'This route is not part of the Harness UI.')}. The page will become interactive only after its server contract, authorization, service wiring, and tests are complete.</p><span class="pill">Not implemented</span></section>`;
}

function toDateTimeLocal(value?: string): string {
  if (!value) return ''
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  const pad = (part: number) => String(part).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`
}

function renderMemory(): string {
  if (capabilities && !capabilities.routes.memoryEpisodes) return renderUnavailable('memory')
  if (memoryLoading && !memoryEpisodes) return `<section class="page-intro"><p class="eyebrow">HARNESS / MEMORY</p><h2>Memory</h2><p class="muted">Persisted episode history and source references.</p></section><section class="empty-state"><h3>Loading memory</h3><p>Reading a bounded episode page from the active project store.</p></section>`;
  if (memoryError && !memoryEpisodes) return `<section class="page-intro"><p class="eyebrow">HARNESS / MEMORY</p><h2>Memory</h2><p class="muted">Persisted episode history and source references.</p></section><section class="empty-state"><h3>Memory unavailable</h3><p>${escapeHtml(memoryError)}</p><button class="button button-secondary" data-memory-retry>Retry</button></section>`;
  const rows = (memoryEpisodes ?? []).map((episode) => `
    <article class="memory-entry">
      <div class="memory-entry-top"><span class="pill">${escapeHtml(episode.outcome)}</span><time datetime="${escapeHtml(episode.ts)}">${escapeHtml(new Date(episode.ts).toLocaleString())}</time></div>
      <h3>${escapeHtml(episode.task)}</h3>
      <p>${escapeHtml(episode.result)}</p>
      <div class="memory-provenance"><span>Session <code>${escapeHtml(episode.sessionId)}</code></span><span>Agent <code>${escapeHtml(episode.agentId)}</code></span><span>Events ${episode.fromSeq}–${episode.toSeq}</span><span>${episode.steps} steps · ${episode.toolCalls} tool calls</span></div>
      ${episode.approach ? `<p class="muted">Approach: ${escapeHtml(episode.approach)}</p>` : ''}
      ${episode.lesson ? `<p class="memory-lesson"><strong>Lesson:</strong> ${escapeHtml(episode.lesson)}</p>` : ''}
    </article>`).join('');
  const compaction = memoryCompaction?.lastRun
    ? `Last automatic compaction: ${escapeHtml(memoryCompaction.lastRun.status)} at ${escapeHtml(memoryCompaction.lastRun.ts)}. Examined ${memoryCompaction.lastRun.examined ?? 0}, promoted ${memoryCompaction.lastRun.promoted ?? 0}, failed ${memoryCompaction.lastRun.failed ?? 0}.${memoryCompaction.lastRun.error ? ` Error: ${escapeHtml(memoryCompaction.lastRun.error)}` : ''}`
    : 'No automatic compaction result is recorded in this process.';
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / MEMORY</p><h2>Memory explorer</h2><p class="muted">Filter persisted episodes by source session, agent, task, outcome, or date range. Every entry retains its source session and event-sequence provenance. Pages are limited to 25 entries.</p></section>
    <section class="panel memory-filters"><div class="section-heading"><div><p class="eyebrow">01 / FILTERS</p><h3>Find episodes</h3></div><span class="subtle">${memoryEpisodes?.length ?? 0} loaded</span></div>
      <form id="memory-filter-form" class="setup-form memory-filter-grid">
        <label for="memory-filter-session">Session ID</label><input id="memory-filter-session" name="sessionId" maxlength="128" value="${escapeHtml(memoryFilters.sessionId ?? '')}" placeholder="Session identifier">
        <label for="memory-filter-agent">Agent ID</label><input id="memory-filter-agent" name="agentId" maxlength="128" value="${escapeHtml(memoryFilters.agentId ?? '')}" placeholder="Agent identifier">
        <label for="memory-filter-task">Task text</label><input id="memory-filter-task" name="task" maxlength="200" value="${escapeHtml(memoryFilters.task ?? '')}" placeholder="Match task text">
        <label for="memory-filter-outcome">Outcome</label><select id="memory-filter-outcome" name="outcome"><option value="">Any outcome</option><option value="done" ${memoryFilters.outcome === 'done' ? 'selected' : ''}>Done</option><option value="max_steps" ${memoryFilters.outcome === 'max_steps' ? 'selected' : ''}>Max steps</option><option value="error" ${memoryFilters.outcome === 'error' ? 'selected' : ''}>Error</option></select>
        <label for="memory-filter-from">From</label><input id="memory-filter-from" name="from" type="datetime-local" value="${escapeHtml(toDateTimeLocal(memoryFilters.from))}">
        <label for="memory-filter-to">To</label><input id="memory-filter-to" name="to" type="datetime-local" value="${escapeHtml(toDateTimeLocal(memoryFilters.to))}">
        <div class="memory-filter-actions"><button class="button button-primary" type="submit" ${memoryLoading ? 'disabled' : ''}>Apply filters</button><button class="button button-secondary" type="button" data-memory-clear ${memoryLoading ? 'disabled' : ''}>Clear filters</button></div>
      </form>
    </section>
    <section class="section-heading"><div><p class="eyebrow">02 / EPISODIC MEMORY</p><h3>Episodes</h3></div><span class="subtle">${memoryEpisodes?.length ?? 0} in this page</span></section>
    ${memoryError ? `<section class="notice"><div><strong>Page refresh failed</strong><p>${escapeHtml(memoryError)}</p></div></section>` : ''}
    ${rows || '<section class="empty-state"><h3>No matching episodes</h3><p>Change or clear the filters. New episodes appear after an agent turn is recorded.</p></section>'}
    <div class="memory-pagination">${memoryNextCursor ? `<button class="button button-secondary" data-memory-next ${memoryLoading ? 'disabled' : ''}>${memoryLoading ? 'Loading…' : 'Load next page'}</button>` : '<span class="subtle">No further episodes</span>'}</div>
    <section class="section-heading"><div><p class="eyebrow">03 / COMPACTION</p><h3>Compaction status</h3></div></section>
    <section class="notice"><div><strong>Process-local status</strong><p>${compaction} This status covers automatic compaction in the current Harness UI process only and resets on restart.</p></div></section>`;
}

async function refreshMemory(cursor?: string): Promise<void> {
  memoryLoading = true;
  memoryError = '';
  if (!memoryEpisodes) render();
  try {
    const [page, compaction] = await Promise.all([
      api.getMemoryEpisodes({ limit: 25, ...memoryFilters, ...(cursor ? { cursor } : {}) }),
      api.getMemoryCompaction(),
    ]);
    memoryEpisodes = cursor ? [...(memoryEpisodes ?? []), ...page.items] : page.items;
    memoryNextCursor = page.nextCursor;
    memoryCompaction = compaction;
  } catch (error) {
    memoryError = error instanceof ApiClientError ? error.message : 'The memory API could not be reached.';
  } finally {
    memoryLoading = false;
    render();
  }
}

async function handleMemoryFilter(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault();
  const data = new FormData(form);
  const value = (key: string) => String(data.get(key) ?? '').trim();
  const fromValue = value('from');
  const toValue = value('to');
  memoryFilters = {
    ...(value('sessionId') ? { sessionId: value('sessionId') } : {}),
    ...(value('agentId') ? { agentId: value('agentId') } : {}),
    ...(value('task') ? { task: value('task') } : {}),
    ...(value('outcome') ? { outcome: value('outcome') as 'done' | 'max_steps' | 'error' } : {}),
    ...(fromValue ? { from: new Date(fromValue).toISOString() } : {}),
    ...(toValue ? { to: new Date(toValue).toISOString() } : {}),
  };
  if (fromValue && toValue && Date.parse(fromValue) >= Date.parse(toValue)) {
    memoryError = 'The start date must be earlier than the end date.';
    render();
    return;
  }
  memoryEpisodes = undefined;
  memoryNextCursor = undefined;
  await refreshMemory();
}

function renderTools(): string {
  if (!capabilities?.routes.tools) return renderUnavailable('tools')
  if (!tools) {
    const message = health === 'checking' ? 'Loading the active-profile tool catalog.' : 'The local API did not return a valid catalog. Reload the UI to retry.'
    return `<section class="page-intro"><p class="eyebrow">HARNESS / TOOLS</p><h2>Tool catalog</h2><p class="muted">Read-only inventory of tools registered in the active profile.</p></section><section class="empty-state"><h3>${health === 'checking' ? 'Loading tool catalog' : 'Tool catalog unavailable'}</h3><p>${message} No tool execution is available from this page.</p></section>`
  }
  const entries = tools.map((tool) => `<article class="tool-card"><div class="tool-card-heading"><h3>${escapeHtml(tool.name)}</h3><span class="pill">${escapeHtml(tool.actionClass)}</span></div><p>${escapeHtml(tool.description)}</p></article>`).join('')
  const activityRows = toolActivity?.map((entry) => `<article class="tool-card"><div class="tool-card-heading"><h3>${escapeHtml(entry.tool)}</h3><span class="pill">${escapeHtml(entry.outcome)}</span></div><p>${escapeHtml(entry.actionClass ?? 'unclassified')} · ${escapeHtml(entry.timestamp)}</p>${entry.errorKind ? `<small>${escapeHtml(entry.errorKind)}</small>` : ''}</article>`).join('') ?? ''
  const activitySection = !capabilities
    ? '<section class="notice"><strong>Recent activity status unavailable</strong><p>Active-profile capabilities could not be loaded.</p></section>'
    : !capabilities.routes.toolActivity
      ? '<section class="notice"><strong>Recent activity unavailable</strong><p>This active profile does not expose a tool activity route.</p></section>'
      : toolActivity === undefined
        ? '<section class="notice"><strong>Recent activity unavailable</strong><p>The local API did not return a valid metadata snapshot. Refresh the UI to retry.</p></section>'
      : `<section class="activity-panel"><div class="section-heading"><div><p class="eyebrow">OBSERVE / RECENT</p><h3>Recent tool activity</h3></div><span class="pill">Process-local · metadata only</span></div><p class="muted">Most recent completed calls. Inputs, outputs, session IDs, and approval payloads are not exposed. Refresh to update this snapshot.</p><div class="tool-grid">${activityRows || '<div class="empty-state"><h3>No tool calls recorded</h3><p>Activity appears after a tool call completes in this process.</p></div>'}</div></section>`
  return `<section class="page-intro"><p class="eyebrow">HARNESS / TOOLS</p><h2>Tool catalog</h2><p class="muted">Read-only inventory of ${tools.length} registered tools in the active profile. Tool execution is not exposed by the browser API.</p></section><section class="tool-grid">${entries || '<div class="empty-state"><h3>No tools registered</h3><p>The active profile did not register any tools.</p></div>'}</section>${activitySection}`
}

function renderSetup(): string {
  const pool = modelPoolSnapshot
  const poolStatus = pool && typeof pool.status === 'object' && pool.status ? pool.status as Record<string, unknown> : {}
  const lastPoolAttempt = poolStatus.lastAttempt && typeof poolStatus.lastAttempt === 'object' ? poolStatus.lastAttempt as Record<string, unknown> : {}
  const poolEntries = pool && Array.isArray(pool.entries) ? pool.entries.filter((entry): entry is Record<string, unknown> => !!entry && typeof entry === 'object' && !Array.isArray(entry)) : []
  const poolHtml = `<section class="setup-panel"><div class="section-heading"><div><p class="eyebrow">02 / MODEL TIERS</p><h3>Small, medium and large models</h3></div><span class="pill">${poolStatus.enabled === true ? 'Enabled' : 'Off by default'}</span></div>
    <p class="setup-disclosure">Routine tasks can use Small models, regular development can use Medium, and complex planning or review can use Large. Routing stays off until enabled. Each provider needs separate binding and project-host consent.</p>
    <div class="memory-provenance"><span>Last active entry: ${escapeHtml(String(poolStatus.activeEntryId ?? 'none yet'))}</span><span>Last switch: ${escapeHtml(String(poolStatus.lastSwitchAt ?? 'not yet'))}</span><span>Last attempt: ${escapeHtml(String(poolStatus.lastAttemptAt ?? 'not yet'))}</span></div>
    <div class="memory-provenance"><span>Routing: ${poolStatus.paused === true ? 'Paused' : 'Enabled'}</span><span>Failovers: ${escapeHtml(String(poolStatus.totalFailovers ?? 0))}</span><span>Escalations: ${escapeHtml(String(poolStatus.totalEscalations ?? 0))}</span></div>
    <p class="muted">Last route: ${escapeHtml(String(lastPoolAttempt.tier ?? 'none'))} / ${escapeHtml(String(lastPoolAttempt.role ?? 'none'))} · ${escapeHtml(String(lastPoolAttempt.selectionReason ?? 'no route reason'))} · ${escapeHtml(String(lastPoolAttempt.outcome ?? 'no attempt'))}${lastPoolAttempt.reason ? ` · ${escapeHtml(String(lastPoolAttempt.reason))}` : ''}</p>
    <div class="setup-actions"><span class="muted">Project egress: ${pool?.projectConsent === true ? 'granted' : 'blocked'}</span>${pool?.projectConsent === true ? '<button class="button button-secondary" type="button" data-model-pool-action="revoke-project">Revoke project consent</button>' : '<button class="button button-primary" type="button" data-model-pool-action="grant-project">Grant project consent</button>'}</div>
    <form id="model-pool-settings-form" class="setup-form">
      <label class="consent-row"><input type="checkbox" name="enabled" ${poolStatus.enabled === true ? 'checked' : ''}><span><strong>Enable automatic routing</strong><small>When off, Harness uses the normal default provider.</small></span></label>
      <label class="setup-field"><span>Default tier</span><select name="defaultTier"><option value="small" ${poolStatus.defaultTier === 'small' ? 'selected' : ''}>Small</option><option value="medium" ${poolStatus.defaultTier === 'medium' ? 'selected' : ''}>Medium</option><option value="large" ${poolStatus.defaultTier === 'large' ? 'selected' : ''}>Large</option></select></label>
      <label class="consent-row"><input type="checkbox" name="failoverEnabled" ${poolStatus.failoverEnabled === true ? 'checked' : ''}><span><strong>Enable provider failover</strong></span></label>
      <label class="consent-row"><input type="checkbox" name="escalationEnabled" ${poolStatus.escalationEnabled === true ? 'checked' : ''}><span><strong>Enable tier escalation</strong></span></label>
      <button class="button button-primary" type="submit">Save routing settings</button>
    </form>
    ${poolEntries.length ? poolEntries.map((entry) => { const health = entry.health && typeof entry.health === 'object' ? entry.health as Record<string, unknown> : {}; const id = escapeHtml(String(entry.id ?? '')); const host = escapeHtml(String(entry.host ?? '')); const priority = Number(entry.priority ?? 50); const bindingReady = entry.hostConsented === true && pool?.projectConsent === true; return `<div class="panel settings-panel"><div class="memory-provenance"><span><strong>${escapeHtml(String(entry.label ?? entry.id ?? 'Provider'))}</strong> · ${escapeHtml(String(entry.tier ?? 'medium'))}</span><span>${escapeHtml(String(entry.provider ?? 'provider'))} / ${escapeHtml(String(entry.model ?? 'model'))}</span><span>${entry.registered === true ? 'Registered' : 'Not active'} · ${escapeHtml(String(health.state ?? 'unknown'))} · binding ${entry.bindingConsent === true ? 'granted' : 'off'} · host ${entry.hostConsented === true ? 'granted' : 'off'}</span></div><div class="setup-actions"><button class="button button-secondary" type="button" data-model-pool-action="toggle" data-id="${id}" data-enabled="${entry.enabled === true ? 'true' : 'false'}">${entry.enabled === true ? 'Disable' : 'Enable'}</button><button class="button button-secondary" type="button" data-model-pool-action="priority-up" data-id="${id}" data-priority="${priority}">Raise priority</button><button class="button button-secondary" type="button" data-model-pool-action="priority-down" data-id="${id}" data-priority="${priority}">Lower priority</button><button class="button button-secondary" type="button" data-model-pool-action="${entry.bindingConsent === true ? 'revoke-binding' : 'grant-binding'}" data-id="${id}" ${entry.bindingConsent !== true && !bindingReady ? 'disabled' : ''}>${entry.bindingConsent === true ? 'Revoke binding' : 'Grant binding'}</button><button class="button button-secondary" type="button" data-model-pool-action="${entry.hostConsented === true ? 'revoke-host' : 'grant-host'}" data-host="${host}">${entry.hostConsented === true ? 'Revoke host' : 'Grant host'}</button><button class="button button-danger" type="button" data-model-pool-action="delete" data-id="${id}">Delete</button></div></div>`; }).join('') : '<p class="muted">No tiered model providers are configured.</p>'}
    <form id="model-pool-test-form" class="setup-form">
      <label class="setup-field"><span>Entry ID</span><input name="id" required maxlength="58" pattern="[a-z0-9][a-z0-9._-]{0,57}" placeholder="small-openai"></label>
      <label class="setup-field"><span>Provider</span><select name="provider"><option value="openai">OpenAI</option><option value="openrouter">OpenRouter</option></select></label>
      <label class="setup-field"><span>Tier</span><select name="tier"><option value="small">Small</option><option value="medium" selected>Medium</option><option value="large">Large</option></select></label>
      <label class="setup-field"><span>Model ID</span><input name="model" required maxlength="128" placeholder="Exact provider model ID"></label>
      <label class="setup-field"><span>API key</span><input name="apiKey" type="password" required minlength="8" maxlength="4096" autocomplete="off"></label>
      <label class="consent-row"><input type="checkbox" name="acknowledgeRemote" required><span><strong>One-off remote test</strong><small>Send one short test request to this provider.</small></span></label>
      <button class="button button-primary" type="submit">Test tiered provider</button>
    </form>
    ${modelPoolTest?.ok === true && typeof modelPoolTest.testId === 'string' ? `<form id="model-pool-save-form" class="setup-form"><label class="consent-row"><input type="checkbox" name="bindingConsent" required><span><strong>Provider binding consent</strong><small>Allow Harness to use this provider.</small></span></label><label class="consent-row"><input type="checkbox" name="projectHostConsent" required><span><strong>Project host consent</strong><small>Allow requests to this provider host.</small></span></label><label class="consent-row"><input type="checkbox" name="projectConsent" required><span><strong>Project egress consent</strong><small>Allow model requests to leave this machine.</small></span></label><button class="button button-primary" type="submit">Save tiered provider</button></form>` : ''}
    ${modelPoolMessage ? `<p class="setup-message" role="status" aria-live="polite">${escapeHtml(modelPoolMessage)}</p>` : ''}</section>`
  const status = providerSetup;
  const runtimeState = !status ? 'Provider setup status is loading.'
    : status.stored && !status.saved ? 'A stored provider record is invalid. Delete it before configuring a new provider.'
    : status.registered && !status.saved ? 'Saved provider configuration is missing or invalid. Restart Harness UI to reconcile provider and consent state.'
    : !status.stored && !status.registered && status.projectConsent ? 'No provider is stored, but project egress consent remains recorded. Revoke it to clear the stale consent record.'
    : status.registered && !status.bindingConsent ? 'Provider binding consent is revoked. Project egress is also revoked; restart Harness UI to unload it.'
    : status.registered && !status.projectConsent ? 'Provider is loaded, but project egress consent is revoked. Remote model calls are blocked.'
    : status.saved && !status.bindingConsent ? 'Provider binding consent is revoked. This provider will not be loaded after restart.'
    : status.registered && status.bindingConsent && status.projectConsent && !!status.host && !status.allowedHosts.includes(status.host) ? 'Provider is loaded, but its host is not on the project model-egress allowlist. Remote model calls are blocked.'
    : status.active ? 'Provider is loaded and both consent gates are active. This is not a live provider health check.'
    : status.restartRequired ? 'Provider settings are saved. Restart Harness UI to apply them.'
    : status.saved ? 'Provider settings are saved but not active.' : 'No provider is configured.';
  const statusHtml = status ? `<div class="setup-status"><div><span class="eyebrow">SAVED PROVIDER</span><strong>${status.saved ? escapeHtml(status.provider ?? 'Provider') : 'None'}</strong><p>${escapeHtml(runtimeState)}</p></div>${status.host ? `<code>${escapeHtml(status.host)}</code>` : ''}${status.lastTestedAt ? `<small>Last successful test: ${escapeHtml(status.lastTestedAt)}${status.lastTestLatencyMs === undefined ? '' : ` · ${status.lastTestLatencyMs} ms`}</small>` : ''}</div>` : `<div class="setup-status"><p>Loading saved provider state...</p></div>`;
  const canSave = !!status && !status.registered && (!status.stored || (status.saved && !status.bindingConsent));
  const testHtml = providerTest ? `<div class="setup-result ${providerTest.ok ? 'success' : 'failure'}" role="status" aria-live="polite"><strong>${providerTest.ok ? 'Connection test passed' : 'Connection test failed'}</strong><p>${escapeHtml(providerTest.provider)} at ${escapeHtml(providerTest.host)} · ${escapeHtml(providerTest.model)}${providerTest.latencyMs === undefined ? '' : ` · ${providerTest.latencyMs} ms`}</p>${providerTest.error ? `<p>${escapeHtml(providerTest.error.kind)}: ${escapeHtml(providerTest.error.message)}</p>` : ''}</div>` : '';
  const saveHtml = providerTest?.ok && providerTest.testId && canSave ? `<form id="provider-save-form" class="setup-form"><p class="eyebrow">ONGOING CONSENT</p><label class="consent-row"><input type="checkbox" name="bindingConsent" required><span><strong>Provider binding consent</strong><small>Allow Harness to use this saved provider for model calls.</small></span></label><label class="consent-row"><input type="checkbox" name="projectConsent" required><span><strong>Project model-egress consent</strong><small>Allow model requests to ${escapeHtml(providerTest.host)} for this project. Sandbox egress is separate and is not granted here.</small></span></label><button class="button button-primary" type="submit">Save provider and grant both consents</button></form>` : '';
  const saveNotice = providerTest?.ok && providerTest.testId && !canSave ? `<p class="setup-message">${!status ? 'Provider status is unavailable. Refresh before saving.' : status.registered && !status.stored ? 'A remote provider is still loaded in the current process. Restart Harness UI to unload it before saving another.' : 'The connection test passed, but the existing provider binding must be revoked or deleted and the UI restarted before another binding can be saved.'}</p>` : '';
  const controls = status && (status.stored || status.projectConsent) ? `<div class="setup-actions">${status.bindingConsent && !status.projectConsent && !!status.host && status.allowedHosts.includes(status.host) ? '<button class="button button-primary" type="button" data-setup-action="grant-project">Grant project egress consent</button>' : ''}${status.projectConsent ? '<button class="button button-secondary" type="button" data-setup-action="revoke-project">Revoke project egress consent</button>' : ''}${status.stored ? '<button class="button button-secondary" type="button" data-setup-action="revoke-binding">Revoke provider binding consent</button><button class="button button-danger" type="button" data-setup-action="delete-provider">Delete saved provider</button>' : ''}</div>` : '';
  return `<section class="page-intro"><p class="eyebrow">HARNESS / CONFIGURE</p><h2>Provider setup</h2><p class="muted">Configure one supported cloud provider. Provider setup is separate from task execution and does not send project files.</p></section>
    ${statusHtml}
    <section class="setup-panel"><div class="section-heading"><div><p class="eyebrow">01 / CONNECTION TEST</p><h3>Test a provider</h3></div><span class="pill">One-off remote request</span></div>
      <p class="setup-disclosure">The test sends one short prompt to the selected HTTPS provider and measures the response. It does not upload project files. Your API key is sent to the local loopback API in this request body, then used only in the provider's authorization header. It is never returned and is not stored in browser storage. The key is saved only after a successful test and your separate ongoing consents.</p>
      <form id="provider-test-form" class="setup-form">
        <label class="setup-field"><span>Provider</span><select name="provider"><option value="openai">OpenAI · api.openai.com</option><option value="openrouter">OpenRouter · openrouter.ai</option></select></label>
        <label class="setup-field"><span>Model</span><input name="model" required maxlength="200" autocomplete="off" placeholder="Enter the exact model ID"></label>
        <label class="setup-field"><span>API key</span><input name="apiKey" type="password" required minlength="8" maxlength="4096" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="Paste provider API key"></label>
        <label class="consent-row"><input type="checkbox" name="acknowledgeRemote" required><span><strong>One-off remote-test acknowledgement</strong><small>I authorize one short connection test to the selected provider. This is not ongoing project consent.</small></span></label>
        <button class="button button-primary" type="submit">Test connection</button>
      </form>
      ${testHtml}
      ${saveHtml}
      ${saveNotice}
      ${providerSetupMessage ? `<p class="setup-message" role="status" aria-live="polite">${escapeHtml(providerSetupMessage)}</p>` : ''}
      ${controls}
    </section>
    ${poolHtml}
    <section class="notice"><div><strong>Separate consent controls</strong><p>Provider binding consent and project model-egress consent are stored separately. Revoking project consent blocks remote model calls immediately. Revoking binding consent also revokes project egress and requires a restart to unload the provider.</p></div></section>`;
}

async function refreshExternalMemory(): Promise<void> {
  externalMemoryMessage = ''
  try {
    const response = await api.getExternalMemory()
    const payload = response && typeof response === 'object' && 'data' in response ? (response as { data: unknown }).data : response
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ApiClientError('invalid-response', 'External memory status is invalid.')
    externalMemoryStatus = payload as Record<string, unknown>
  } catch (error) { externalMemoryMessage = error instanceof ApiClientError ? error.message : 'External memory status could not be loaded.' }
  render()
}
async function handleExternalMemoryTest(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault()
  const data = new FormData(form)
  externalMemoryMessage = 'Testing the local endpoint…'
  externalMemoryTest = undefined
  render()
  try {
    const response = await api.postJson('/api/v1/external-memory/test', { transport: String(data.get('transport') ?? ''), endpoint: String(data.get('endpoint') ?? '').trim(), apiKey: String(data.get('apiKey') ?? ''), searchTool: String(data.get('searchTool') ?? '').trim(), writeTool: String(data.get('writeTool') ?? '').trim() }, 15_000)
    const payload = response && typeof response === 'object' && 'data' in response ? (response as { data: unknown }).data : response
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) throw new ApiClientError('invalid-response', 'External memory test returned invalid data.')
    externalMemoryTest = payload as Record<string, unknown>
    externalMemoryMessage = externalMemoryTest.ok === true ? 'Connection test passed. Save it, then grant consent separately.' : String(externalMemoryTest.error ?? 'Connection test failed.')
  } catch (error) { externalMemoryMessage = error instanceof ApiClientError ? error.message : 'External memory connection test failed.' }
  render()
}
async function handleExternalMemoryAction(element: HTMLElement): Promise<void> {
  const action = element.dataset.externalMemoryAction ?? ''
  try {
    if (action === 'save') { if (externalMemoryTest?.ok !== true || typeof externalMemoryTest.testId !== 'string') return; await api.postJson('/api/v1/external-memory/save', { testId: externalMemoryTest.testId }); externalMemoryTest = undefined; externalMemoryMessage = 'Endpoint saved. Grant separate consent before enabling external memory.' }
    else if (action === 'grant') { if (!window.confirm('Grant this endpoint permission to receive redacted project queries and approved memory writes? This consent is separate from model-provider egress.')) return; await api.postJson('/api/v1/external-memory/consent/grant', { confirm: true }); externalMemoryMessage = 'External-memory consent granted. The connection remains disabled until you enable it.' }
    else if (action === 'revoke') { if (!window.confirm('Revoke external-memory consent? Recall and writes will stop immediately.')) return; await api.postJson('/api/v1/external-memory/consent/revoke', { confirm: true }); externalMemoryMessage = 'External-memory consent revoked.' }
    else if (action === 'enable') { await api.postJson('/api/v1/external-memory/enable', { enabled: true }); externalMemoryMessage = 'External memory enabled.' }
    else if (action === 'disable') { await api.postJson('/api/v1/external-memory/enable', { enabled: false }); externalMemoryMessage = 'External memory disabled.' }
    else if (action === 'auto-write') { const enabled = element.dataset.enabled === 'true'; if (enabled && !window.confirm('Allow one idempotent summary write after each completed task? Each write still requires owner approval.')) return; await api.postJson('/api/v1/external-memory/auto-write', { enabled }); externalMemoryMessage = enabled ? 'Automatic task summaries enabled.' : 'Automatic task summaries disabled.' }
    else if (action === 'remove') { if (!window.confirm('Remove the external-memory endpoint and delete its saved credential?')) return; await api.postJson('/api/v1/external-memory/remove', { confirm: true }); externalMemoryTest = undefined; externalMemoryMessage = 'External-memory connection removed.' }
    else return
    const response = await api.getExternalMemory()
    const payload = response && typeof response === 'object' && 'data' in response ? (response as { data: unknown }).data : response
    if (payload && typeof payload === 'object' && !Array.isArray(payload)) externalMemoryStatus = payload as Record<string, unknown>
  } catch (error) { externalMemoryMessage = error instanceof ApiClientError ? error.message : 'External-memory settings could not be updated.' }
  render()
}

async function refreshModelPoolSnapshot(): Promise<void> {
  const response = await api.getModelPool();
  const payload = response && typeof response === 'object' && 'data' in response
    ? (response as { data: unknown }).data : response;
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new ApiClientError('invalid-response', 'The model-pool status endpoint returned an invalid response.');
  }
  modelPoolSnapshot = payload as Record<string, unknown>;
}

async function handleModelPoolAction(element: HTMLElement): Promise<void> {
  const action = element.dataset.modelPoolAction ?? '';
  const id = element.dataset.id ?? '';
  const host = element.dataset.host ?? '';
  const priority = Number(element.dataset.priority ?? 50);
  try {
    if (action === 'toggle') {
      await api.postJson('/api/v1/model-pool/entry/update', { id, changes: { enabled: element.dataset.enabled !== 'true' } });
    } else if (action === 'priority-up' || action === 'priority-down') {
      const next = Math.max(0, Math.min(10_000, priority + (action === 'priority-up' ? -1 : 1)));
      await api.postJson('/api/v1/model-pool/entry/update', { id, changes: { priority: next } });
    } else if (action === 'grant-binding') {
      if (!window.confirm('Grant this provider binding consent? Harness will be able to use its saved credential when project egress and host consent are also active.')) return;
      await api.postJson('/api/v1/model-pool/entry/grant-binding', { id, confirm: true });
    } else if (action === 'revoke-binding') {
      if (!window.confirm('Revoke provider binding consent? This provider will be unregistered immediately.')) return;
      await api.postJson('/api/v1/model-pool/entry/revoke-binding', { id });
    } else if (action === 'grant-host') {
      if (!window.confirm(`Allow model requests to ${host} for this project? This is separate from project egress consent.`)) return;
      await api.postJson('/api/v1/model-pool/host/grant', { host, confirm: true });
    } else if (action === 'revoke-host') {
      if (!window.confirm(`Revoke host consent for ${host}? Every provider entry using this host will be unregistered.`)) return;
      await api.postJson('/api/v1/model-pool/host/revoke', { host });
    } else if (action === 'delete') {
      if (!window.confirm(`Delete provider entry ${id} and its saved credential?`)) return;
      await api.postJson('/api/v1/model-pool/entry/delete', { id });
    } else if (action === 'grant-project') {
      if (!window.confirm('Grant project model-egress consent? Model requests may leave this machine for the explicitly host-consented providers.')) return;
      await api.postJson('/api/v1/model-pool/project-consent/grant', { confirm: true });
    } else if (action === 'revoke-project') {
      if (!window.confirm('Revoke project model-egress consent? All tiered remote provider calls will be blocked.')) return;
      await api.postJson('/api/v1/model-pool/project-consent/revoke', { confirm: true });
    } else {
      return;
    }
    await refreshModelPoolSnapshot();
    modelPoolMessage = 'Model-pool settings updated.';
  } catch (error) {
    modelPoolMessage = error instanceof ApiClientError ? error.message : 'The model-pool action could not be completed.';
  }
  render();
}

async function handleModelPoolSettingsSave(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault();
  const data = new FormData(form);
  const status = modelPoolSnapshot?.status && typeof modelPoolSnapshot.status === 'object'
    ? modelPoolSnapshot.status as Record<string, unknown> : {};
  const defaultTier = data.get('defaultTier');
  if (defaultTier !== 'small' && defaultTier !== 'medium' && defaultTier !== 'large') {
    modelPoolMessage = 'Select a valid default tier.';
    render();
    return;
  }
  try {
    await api.postJson('/api/v1/model-pool/settings', {
      enabled: data.get('enabled') === 'on',
      policyVersion: Number(status.policyVersion ?? 1),
      defaultTier,
      minimumTier: status.minimumTier === 'medium' || status.minimumTier === 'large' ? status.minimumTier : 'small',
      maximumTier: status.maximumTier === 'small' || status.maximumTier === 'medium' ? status.maximumTier : 'large',
      maxFailovers: Number(status.maxFailovers ?? 1),
      maxEscalations: Number(status.maxEscalations ?? 1),
      maxWaitMs: Number(status.maxWaitMs ?? 60_000),
      failoverEnabled: data.get('failoverEnabled') === 'on',
      escalationEnabled: data.get('escalationEnabled') === 'on',
    });
    await refreshModelPoolSnapshot();
    modelPoolMessage = 'Routing settings saved.';
  } catch (error) {
    modelPoolMessage = error instanceof ApiClientError ? error.message : 'Routing settings could not be saved.';
  }
  render();
}

async function handleModelPoolTest(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault();
  const data = new FormData(form);
  const id = String(data.get('id') ?? '').trim();
  const provider = data.get('provider');
  const tier = data.get('tier');
  const model = String(data.get('model') ?? '').trim();
  const apiKey = String(data.get('apiKey') ?? '');
  if (!/^[a-z0-9][a-z0-9._-]{0,57}$/.test(id) ||
      (provider !== 'openai' && provider !== 'openrouter') ||
      (tier !== 'small' && tier !== 'medium' && tier !== 'large') ||
      !model || !apiKey || data.get('acknowledgeRemote') !== 'on') {
    modelPoolMessage = 'Enter a valid entry ID, provider, tier, model and key, then acknowledge the one-off test.';
    render();
    return;
  }
  modelPoolTest = undefined;
  modelPoolMessage = 'Testing the provider. This sends one short remote request.';
  render();
  try {
    const response = await api.postJson('/api/v1/model-pool/providers/test', {
      id, provider, tier, model, apiKey, acknowledgeRemote: true,
    }, 30_000);
    const payload = response && typeof response === 'object' && 'data' in response
      ? (response as { data: unknown }).data : response;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload) ||
        typeof (payload as Record<string, unknown>).ok !== 'boolean') {
      throw new ApiClientError('invalid-response', 'The model-pool test returned an invalid response.');
    }
    modelPoolTest = payload as Record<string, unknown>;
    modelPoolMessage = modelPoolTest.ok === true
      ? 'Test passed. Review all three separate consent choices before saving.'
      : 'The test failed. The API key was not saved.';
  } catch (error) {
    modelPoolMessage = error instanceof ApiClientError ? error.message : 'The tiered provider test failed.';
  }
  render();
}

async function handleModelPoolSave(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault();
  const data = new FormData(form);
  if (typeof modelPoolTest?.testId !== 'string' ||
      data.get('bindingConsent') !== 'on' ||
      data.get('projectHostConsent') !== 'on' ||
      data.get('projectConsent') !== 'on') {
    modelPoolMessage = 'All three consent choices and a successful test are required.';
    render();
    return;
  }
  modelPoolMessage = 'Saving the credential, provider entry and consent records...';
  render();
  try {
    await api.postJson('/api/v1/model-pool/providers/save', {
      testId: modelPoolTest.testId, bindingConsent: true, projectHostConsent: true, projectConsent: true,
    });
    modelPoolTest = undefined;
    const response = await api.getModelPool();
    if (response && typeof response === 'object' && 'data' in response &&
        (response as { data: unknown }).data && typeof (response as { data: unknown }).data === 'object') {
      modelPoolSnapshot = (response as { data: Record<string, unknown> }).data;
    }
    modelPoolMessage = 'Provider saved. It is registered only when both consent gates and runtime policy allow it.';
  } catch (error) {
    modelPoolMessage = error instanceof ApiClientError ? error.message : 'The tiered provider could not be saved.';
  }
  render();
}

async function handleProviderTest(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault();
  const data = new FormData(form);
  const provider = data.get('provider');
  const model = String(data.get('model') ?? '').trim();
  const apiKey = String(data.get('apiKey') ?? '');
  if ((provider !== 'openai' && provider !== 'openrouter') || !model || !apiKey || data.get('acknowledgeRemote') !== 'on') {
    providerSetupMessage = 'Select a provider, enter a model and key, and acknowledge the one-off remote test.';
    render();
    return;
  }
  providerTest = undefined;
  providerSetupMessage = 'Testing the selected provider. The request may take up to 30 seconds.';
  render();
  try {
    providerTest = await api.testProvider({ provider, model, apiKey, acknowledgeRemote: true });
    const canSave = !!providerSetup && !providerSetup.registered && (!providerSetup.stored || (providerSetup.saved && !providerSetup.bindingConsent));
    providerSetupMessage = providerTest.ok ? (canSave ? 'Test passed. Review both ongoing consent choices before saving.' : !providerSetup ? 'Test passed, but provider status is unavailable. Refresh before saving.' : providerSetup.registered && !providerSetup.stored ? 'Test passed, but a remote provider is still loaded in the current process. Restart Harness UI before saving another.' : 'Test passed, but the existing provider binding must be revoked or deleted and the UI restarted before another binding can be saved.') : 'The test did not pass. The key was not saved.';
  } catch (error) {
    providerSetupMessage = error instanceof ApiClientError ? error.message : 'The provider test could not be completed.';
  }
  render();
}

async function handleProviderSave(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault();
  const data = new FormData(form);
  if (!providerTest?.ok || !providerTest.testId || data.get('bindingConsent') !== 'on' || data.get('projectConsent') !== 'on') {
    providerSetupMessage = 'Both ongoing consent choices are required before saving.';
    render();
    return;
  }
  providerSetupMessage = 'Saving the provider credential and consent records...';
  render();
  try {
    const saved = await api.saveProvider({ testId: providerTest.testId, bindingConsent: true, projectConsent: true });
    providerTest = undefined;
    providerSetupMessage = saved.restartRequired ? 'Provider saved. Restart Harness to load it.' : 'Provider saved and loaded. You can create a task now.';
    await refreshProviderSetup();
    providers = (await api.getProviders().catch(() => undefined))?.providers ?? providers;
  } catch (error) {
    providerSetupMessage = error instanceof ApiClientError ? error.message : 'The provider could not be saved.';
  }
  render();
}

async function handleSetupAction(event: Event, action: string): Promise<void> {
  event.preventDefault();
  if (action === 'grant-project') {
    if (!window.confirm(`Grant project model-egress consent for ${providerSetup?.host ?? 'the saved provider'}? Model requests may leave this machine for that provider. Sandbox egress is not affected.`)) return;
    try { await api.grantProjectConsent(); providerSetupMessage = 'Project model-egress consent granted for the saved provider host.'; }
    catch (error) { providerSetupMessage = error instanceof ApiClientError ? error.message : 'Project consent could not be granted.'; }
  } else if (action === 'revoke-project') {
    if (!window.confirm('Revoke project model-egress consent? Remote model calls will be blocked.')) return;
    try { await api.revokeProjectConsent(); providerSetupMessage = 'Project model-egress consent revoked.'; }
    catch (error) { providerSetupMessage = error instanceof ApiClientError ? error.message : 'Consent could not be revoked.'; }
  } else if (action === 'revoke-binding') {
    if (!window.confirm('Revoke provider binding consent and project egress consent? Restart will be required to unload the provider.')) return;
    try { await api.revokeBindingConsent(); providerSetupMessage = 'Binding and project consent revoked. Restart Harness UI to unload the provider.'; }
    catch (error) { providerSetupMessage = error instanceof ApiClientError ? error.message : 'Binding consent could not be revoked.'; }
  } else if (action === 'delete-provider') {
    if (!window.confirm('Delete the saved provider credential and revoke project egress consent? Restart will be required to unload the provider.')) return;
    try { await api.deleteProvider(); providerSetupMessage = 'Saved provider deleted and project egress revoked. Restart Harness UI to unload the provider.'; }
    catch (error) { providerSetupMessage = error instanceof ApiClientError ? error.message : 'The provider could not be deleted.'; }
  }
  await refreshProviderSetup();
  render();
}

async function refreshProviderSetup(): Promise<void> {
  try { providerSetup = await api.getProviderSetup(); }
  catch { providerSetup = undefined; }
}

function renderTasks(): string {
  if (capabilities && !capabilities.routes.tasks) return renderUnavailable('tasks')
  const rows = (tasks ?? []).map((task) => `
    <button type="button" class="task-row ${taskSelected?.id === task.id ? 'selected' : ''}" data-task-select="${escapeHtml(task.id)}">
      <span class="task-row-main"><strong>${escapeHtml(task.prompt.slice(0, 110))}</strong><small>${escapeHtml(task.id)} · ${escapeHtml(new Date(task.createdAt).toLocaleString())}</small></span>
      <span class="pill">${escapeHtml(task.status.replace('_', ' '))}</span>
    </button>`).join('')
  const recallEvents = (taskEvents ?? []).filter((event) => event.type === 'memory.recall')
  const recallList = recallEvents.map((event) => { const summary = event.summary; return '<li><strong>' + escapeHtml(String(summary.status ?? 'unknown')) + '</strong> · ' + escapeHtml(String(summary.count ?? 0)) + ' items · ' + escapeHtml(String(summary.chars ?? 0)) + ' chars' + (typeof summary.sources === 'string' ? '<p>' + escapeHtml(summary.sources) + '</p>' : '') + (typeof summary.warning === 'string' ? '<p>' + escapeHtml(summary.warning) + '</p>' : '') + '</li>' }).join('')
  const timelineRows = (taskEvents ?? []).map((event) => {
    const summary = event.summary
    const diffKey = taskSelected ? `${taskSelected.id}:${event.seq}` : ''
    const diffView = diffKey ? taskDiffViews[diffKey] : undefined
    const diff = event.type === 'file.change' && typeof summary.diffPreview === 'string'
      ? `<details class="task-diff"><summary>Review ${escapeHtml(String(summary.operation ?? 'file'))} diff · ${escapeHtml(String(summary.path ?? 'project file'))}</summary>${diffView?.loaded ? `<pre class="task-output">${escapeHtml(diffView.content ?? '')}</pre><small>Full diff verified · SHA-256 ${escapeHtml(diffView.sha256 ?? '')}</small>` : `<pre class="task-output">${escapeHtml(summary.diffPreview)}</pre><small>Before ${escapeHtml(String(summary.beforeSha256 ?? 'unknown'))} · after ${escapeHtml(String(summary.afterSha256 ?? 'unknown'))} · ${escapeHtml(String(summary.diffBytes ?? 0))} diff bytes</small><button class="button button-secondary" type="button" data-task-diff-load data-task-id="${escapeHtml(taskSelected?.id ?? '')}" data-task-diff-seq="${event.seq}" ${diffView?.loading ? 'disabled' : ''}>${diffView?.loading ? 'Loading full diff…' : 'Load full diff'}</button>${diffView?.error ? `<p class="notice">${escapeHtml(diffView.error)}</p>` : ''}`}${summary.diffTruncated === true ? '<p class="muted">The stored diff reached its 1 MiB source cap. Before/after hashes cover the complete file contents.</p>' : ''}</details>`
      : `<p>${escapeHtml(JSON.stringify(summary))}</p>`
    return `<li><div class="task-event-head"><strong>${escapeHtml(event.type.replaceAll('.', ' / '))}</strong><time datetime="${escapeHtml(event.ts)}">${escapeHtml(new Date(event.ts).toLocaleTimeString())}</time></div>${diff}<small>Sequence ${event.seq}${event.actor ? ` · ${escapeHtml(event.actor)}` : ''}</small></li>`
  }).join('')
  const selected = taskSelected ? `
    <section class="panel task-detail">
      <div class="section-heading"><div><p class="eyebrow">TASK DETAIL</p><h3>${escapeHtml(taskSelected.status.replace('_', ' '))}</h3></div><span class="pill">v${taskSelected.version}</span></div>
      <p>${escapeHtml(taskSelected.prompt)}</p>
      ${taskSelected.promptTruncated ? '<p class="muted">The prompt preview was clipped at the API response limit. The stored task record remains unchanged.</p>' : ''}
      <div class="memory-provenance"><span>Task <code>${escapeHtml(taskSelected.id)}</code></span><span>Session <code>${escapeHtml(taskSelected.sessionId)}</code></span></div>
      <div class="memory-provenance"><span>Created ${escapeHtml(new Date(taskSelected.createdAt).toLocaleString())}</span><span>Updated ${escapeHtml(new Date(taskSelected.updatedAt).toLocaleString())}</span></div>
      ${taskSelected.provider ? `<p class="muted">Provider: ${escapeHtml(taskSelected.provider)} ${taskSelected.model ? `· ${escapeHtml(taskSelected.model)}` : ''}</p>` : ''}
      ${taskSelected.result ? `<pre class="task-output">${escapeHtml(taskSelected.result)}</pre>` : ''}
      ${taskSelected.resultTruncated ? '<p class="muted">The stored result exceeds the response preview limit and is shown partially.</p>' : ''}
      ${taskSelected.error ? `<section class="notice"><div><strong>Execution stopped</strong><p>${escapeHtml(taskSelected.error)}</p>${taskSelected.errorTruncated ? '<p>The error detail was clipped at the API response limit.</p>' : ''}</div></section>` : ''}
      ${['queued', 'running', 'waiting_approval'].includes(taskSelected.status) ? `<button class="button button-danger" type="button" data-task-cancel ${taskCancelling ? 'disabled' : ''}>${taskCancelling ? 'Cancelling…' : 'Cancel task'}</button>` : ''}
      ${['completed', 'failed', 'cancelled', 'interrupted'].includes(taskSelected.status) ? '<button class="button button-secondary" type="button" data-task-revert>Revert file changes</button>' : ''}
      ${taskRevertMessage?.id === taskSelected.id ? `<p class="muted" role="status">${escapeHtml(taskRevertMessage.text)}</p>` : ''}
      ${recallEvents.length ? '<section class="panel"><div class="section-heading"><div><p class="eyebrow">EXTERNAL MEMORY</p><h3>Recall</h3></div><span class="subtle">' + recallEvents.length + ' searches</span></div><ul>' + recallList + '</ul></section>' : ''}
      <div class="section-heading task-timeline-heading"><div><p class="eyebrow">EXECUTION TRACE</p><h3>Timeline</h3></div><span class="subtle">${taskEvents?.length ?? 0} events</span></div>
      ${timelineRows ? `<ol class="task-timeline">${timelineRows}</ol>` : '<p class="muted">Execution events will appear here as the task runs.</p>'}
      ${taskEventsNextAfterSeq !== undefined ? '<button class="button button-secondary" type="button" data-task-events-next>Load next events</button>' : ''}
    </section>` : '<section class="empty-state"><h3>Select a task</h3><p>Choose a task to inspect its current state and result.</p></section>'
  const budgetText = budgets?.configured && budgets.status
    ? `Requests today: ${budgets.status.requests.day.used}${budgets.status.requests.day.hard === undefined ? '' : ` / ${budgets.status.requests.day.hard}`}. Tokens today: ${budgets.status.tokens.day.used}${budgets.status.tokens.day.hard === undefined ? '' : ` / ${budgets.status.tokens.day.hard}`}.`
    : 'No active budget limit is reported by the current profile.'
  const providerOptions = (providers ?? []).map((provider) => `<option value="${escapeHtml(provider)}" ${taskProviderDraft === provider ? 'selected' : ''}>${escapeHtml(provider)}</option>`).join('')
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / TASKS</p><h2>Tasks</h2><p class="muted">Submit a governed task to the active coding profile. Each submission receives a durable task ID and session record. Tool policy and approvals remain enforced during execution.</p></section>
    ${taskError ? `<section class="notice"><div><strong>Task service unavailable</strong><p>${escapeHtml(taskError)}</p></div></section>` : ''}
    ${taskMessage ? `<section class="notice"><div><p>${escapeHtml(taskMessage)}</p></div></section>` : ''}
    ${taskSessionId ? `<section class="notice"><div><strong>Continuing from a forked session</strong><p><code>${escapeHtml(taskSessionId)}</code></p></div></section>` : ''}
    <section class="panel task-create">
      <div class="section-heading"><div><p class="eyebrow">01 / NEW TASK</p><h3>What should Harness do?</h3></div></div>
      <form id="task-create-form" class="setup-form">
        <label for="task-prompt">Task instructions</label>
        <textarea id="task-prompt" name="prompt" rows="4" maxlength="16000" required placeholder="Describe the change, constraints, and expected result.">${escapeHtml(taskPromptDraft)}</textarea>
        ${providerOptions ? `<label for="task-provider">Provider</label><select id="task-provider" name="provider"><option value="" ${taskProviderDraft ? '' : 'selected'}>Use active default</option>${providerOptions}</select>` : '<p class="muted">No configured provider was returned. Configure a provider in Setup before submitting work.</p>'}
        <p class="muted">Budget preview: ${escapeHtml(budgetText)}</p>
        <button class="button button-primary" type="submit" ${taskSubmitting || (providers?.length === 0) ? 'disabled' : ''}>${taskSubmitting ? 'Submitting…' : 'Create task'}</button>
      </form>
    </section>
    <section class="task-layout">
      <section class="panel task-list">
        <div class="section-heading"><div><p class="eyebrow">02 / HISTORY</p><h3>Recent tasks</h3></div><span class="subtle">${tasks?.length ?? 0} loaded</span></div>
        ${taskLoading && !tasks ? '<p class="muted">Loading tasks…</p>' : rows || '<div class="empty-state"><h3>No tasks yet</h3><p>Submitted tasks will appear here.</p></div>'}
        <div class="memory-pagination">${taskNextCursor ? '<button class="button button-secondary" type="button" data-task-next>Load next page</button>' : '<span class="subtle">End of task history</span>'}</div>
        ${taskError && !tasks ? '<button class="button button-secondary" type="button" data-task-retry>Retry</button>' : ''}
      </section>
      ${selected}
    </section>`
}

async function refreshTasks(cursor?: string): Promise<void> {
  const before = JSON.stringify({ tasks, taskSelected, taskEventsLength: taskEvents?.length, taskEventsLastSeq: taskEvents?.[taskEvents.length - 1]?.seq, taskNextCursor, taskError })
  taskLoading = true
  if (!tasks && current === 'tasks') render()
  try {
    const page = await api.getTasks({ limit: 25, ...(cursor ? { cursor } : {}) })
    if (cursor) {
      tasks = [...(tasks ?? []), ...page.items]
      taskNextCursor = page.nextCursor
    } else {
      const previous = tasks ?? []
      const olderPagesLoaded = previous.length > page.items.length
      const freshIds = new Set(page.items.map((item) => item.id))
      tasks = [...page.items, ...previous.filter((item) => !freshIds.has(item.id))]
      if (!olderPagesLoaded) taskNextCursor = page.nextCursor
    }
    if (taskSelected) {
      const selectedId = taskSelected.id
      taskSelected = await api.getTask(selectedId).catch(() => taskSelected)
      if (taskEventsTaskId !== selectedId) {
        taskEvents = undefined
        taskEventsNextAfterSeq = undefined
        taskEventsTaskId = selectedId
      }
      if (!taskEvents?.length) {
        const timeline = await api.getTaskEvents(selectedId, { limit: 25 })
        taskEvents = timeline.items
        taskEventsNextAfterSeq = timeline.nextAfterSeq
      } else if (taskEventsNextAfterSeq === undefined) {
        const timeline = await api.getTaskEvents(selectedId, { limit: 25, afterSeq: taskEvents[taskEvents.length - 1]!.seq })
        taskEvents = [...taskEvents, ...timeline.items]
        taskEventsNextAfterSeq = timeline.nextAfterSeq
      }
    }
  } catch (error) {
    taskError = error instanceof ApiClientError ? error.message : 'The task API could not be reached.'
  } finally {
    taskLoading = false
    const after = JSON.stringify({ tasks, taskSelected, taskEventsLength: taskEvents?.length, taskEventsLastSeq: taskEvents?.[taskEvents.length - 1]?.seq, taskNextCursor, taskError })
    renderIfChanged('tasks', before, after)
    if (current === 'tasks') {
      if (taskPollTimer !== undefined) window.clearTimeout(taskPollTimer)
      taskPollTimer = window.setTimeout(() => { taskPollTimer = undefined; void refreshTasks() }, 2_000)
    } else if (taskPollTimer !== undefined) { window.clearTimeout(taskPollTimer); taskPollTimer = undefined; }
  }
}

async function selectTask(id: string): Promise<void> {
  taskEvents = undefined
  taskEventsNextAfterSeq = undefined
  taskEventsTaskId = id
  taskError = ''
  try {
    taskSelected = await api.getTask(id)
    const timeline = await api.getTaskEvents(id, { limit: 25 })
    taskEvents = timeline.items
    taskEventsNextAfterSeq = timeline.nextAfterSeq
    taskError = ''
  } catch (error) {
    taskError = error instanceof ApiClientError ? error.message : 'Task details could not be loaded.'
  }
  render()
}

async function loadTaskEvents(id: string, afterSeq: number): Promise<void> {
  taskError = ''
  try {
    const page = await api.getTaskEvents(id, { limit: 25, afterSeq })
    taskEvents = [...(taskEvents ?? []), ...page.items]
    taskEventsNextAfterSeq = page.nextAfterSeq
  } catch (error) {
    taskError = error instanceof ApiClientError ? error.message : 'The task timeline could not be loaded.'
  }
  render()
}

async function handleTaskCreate(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault()
  const data = new FormData(form)
  const prompt = String(data.get('prompt') ?? '')
  const provider = String(data.get('provider') ?? '')
  taskSubmitting = true
  taskError = ''
  taskMessage = ''
  const submit = form.querySelector<HTMLButtonElement>('button[type="submit"]')
  if (submit) { submit.disabled = true; submit.textContent = 'Submitting…' }
  try {
    const created = await api.createTask({ prompt, idempotencyKey: taskSubmissionKey, ...(provider ? { provider } : {}), ...(taskSessionId ? { sessionId: taskSessionId } : {}) })
    taskSelected = created.task
    taskEvents = undefined
    taskEventsNextAfterSeq = undefined
    taskEventsTaskId = undefined
    taskPromptDraft = ''
    taskProviderDraft = ''
    taskSubmissionKey = crypto.randomUUID()
    taskSessionId = undefined
    taskMessage = created.created ? 'Task accepted and queued. Execution is handled by the active profile.' : 'This request was already submitted. Showing the existing task.'
    form.reset()
    await refreshTasks()
  } catch (error) {
    taskError = error instanceof ApiClientError ? error.message : 'Task creation failed. Retrying keeps the same idempotency key.'
  } finally {
    taskSubmitting = false
    render()
  }
}

async function handleTaskRevert(task: TaskRecord): Promise<void> {
  try {
    const { restored, skipped } = await api.revertTask({ id: task.id })
    const parts = [restored.length ? `Reverted: ${restored.join(', ')}.` : 'Nothing was reverted.']
    if (skipped.length) parts.push(`Left alone because they changed since the task: ${skipped.join(', ')}.`)
    taskRevertMessage = { id: task.id, text: parts.join(' ') }
  } catch (error) {
    taskRevertMessage = { id: task.id, text: error instanceof ApiClientError ? error.message : 'Revert failed.' }
  }
  render()
}

async function handleTaskCancel(task: TaskRecord): Promise<void> {
  taskError = ''
  taskCancelling = true
  render()
  try {
    taskSelected = await api.cancelTask({ id: task.id, expectedVersion: task.version })
    taskMessage = taskSelected.status === 'cancelled' ? 'Queued task cancelled.' : 'Cancellation requested. The active run will stop at its next cancellation check.'
    await refreshTasks()
  } catch (error) {
    const message = error instanceof ApiClientError ? error.message : 'Task cancellation failed.'
    await refreshTasks()
    taskError = message
    render()
  } finally {
    taskCancelling = false
    render()
  }
}

function renderApprovals(): string {
  if (capabilities && !capabilities.routes.approvals) return renderUnavailable('approvals')
  const historyRows = (approvalHistory ?? []).map((item) => `<article class="approval-history-row"><div><strong>${escapeHtml(item.tool)}</strong><span class="pill">${escapeHtml(item.status)}</span></div><p>${escapeHtml(item.reason)}</p><small>${escapeHtml(item.decision?.by ?? 'system')} · ${escapeHtml(item.decision?.decidedAt ? new Date(item.decision.decidedAt).toLocaleString() : item.expiresAt)}</small>${item.decision?.note ? `<p>${escapeHtml(item.decision.note)}</p>` : ''}</article>`).join('')
  const rows = (approvals ?? []).map((approval) => {
    const snapshotState = approvalSnapshot?.id === approval.id ? approvalSnapshot : undefined
    const snapshotReview = snapshotState?.loaded
      ? `<pre class="task-output">${escapeHtml(snapshotState.content)}</pre><small>Full redacted snapshot verified · SHA-256 ${escapeHtml(snapshotState.sha256 ?? '')}</small>`
      : `<p class="muted">Full immutable snapshot · ${approval.inputBytes.toLocaleString()} bytes. Load and verify the complete redacted content before approving.</p><button class="button button-secondary" type="button" data-approval-content-load="${escapeHtml(approval.id)}" ${snapshotState?.loading ? 'disabled' : ''}>${snapshotState?.loading ? 'Loading full snapshot…' : 'Load full snapshot'}</button>${snapshotState?.error ? `<p class="notice">${escapeHtml(snapshotState.error)}</p>` : ''}`
    return `
      <article class="memory-entry approval-card">
        <div class="memory-entry-top"><span class="pill">${escapeHtml(approval.actionClass)}</span><time datetime="${escapeHtml(approval.requestedAt)}">Expires ${escapeHtml(new Date(approval.expiresAt).toLocaleTimeString())}</time></div>
        <h3>${escapeHtml(approval.tool)}</h3>
        <p>${escapeHtml(approval.reason)}</p>
        <div class="memory-provenance"><span>Approval <code>${escapeHtml(approval.id)}</code></span><span>Session <code>${escapeHtml(approval.sessionId)}</code></span><span>Version ${approval.version}</span></div>
        <details open><summary>Review immutable request snapshot</summary>${snapshotReview}</details>
        <div class="setup-actions"><button class="button button-primary" type="button" data-approval-action="approve" data-approval-id="${escapeHtml(approval.id)}" data-approval-version="${approval.version}" ${approvalSubmittingId === approval.id || !snapshotState?.loaded ? 'disabled' : ''}>Approve</button><button class="button button-danger" type="button" data-approval-action="deny" data-approval-id="${escapeHtml(approval.id)}" data-approval-version="${approval.version}" ${approvalSubmittingId === approval.id ? 'disabled' : ''}>Deny</button></div>
      </article>`
  }).join('')
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / APPROVALS</p><h2>Approval inbox</h2><p class="muted">Review immutable policy snapshots for the active Harness process. Decisions are version-checked, expire automatically, and are recorded in the session audit log.</p></section>
    ${approvalError ? `<section class="notice"><div><strong>Approval inbox unavailable</strong><p>${escapeHtml(approvalError)}</p></div></section>` : ''}
    ${approvalMessage ? `<section class="notice"><div><p>${escapeHtml(approvalMessage)}</p></div></section>` : ''}
    <section class="section-heading"><div><p class="eyebrow">01 / WAITING FOR REVIEW</p><h3>Pending decisions</h3></div><span class="subtle">${pendingApprovalCount} pending</span></section>
    ${approvalLoading && !approvals ? '<section class="empty-state"><h3>Loading approvals…</h3></section>' : rows || '<section class="empty-state"><h3>No pending approvals</h3><p>Policy holds appear here only while the originating task is waiting for a decision.</p></section>'}
    <div class="memory-pagination">${approvalNextCursor ? '<button class="button button-secondary" type="button" data-approval-next>Load next page</button>' : '<span class="subtle">No further approvals</span>'}</div>
    <section class="panel approval-history"><div class="section-heading"><div><p class="eyebrow">02 / AUDIT</p><h3>Recent decisions</h3></div><span class="subtle">${approvalHistory?.length ?? 0} records</span></div>
      ${historyRows || '<p class="muted">No approval decisions have been recorded yet.</p>'}
      ${approvalHistoryNextCursor ? '<button class="button button-secondary" type="button" data-approval-history-next>Load older decisions</button>' : ''}
    </section>
    ${approvalError && !approvals ? '<button class="button button-secondary" type="button" data-approval-retry>Retry</button>' : ''}`
}

async function refreshApprovalBadge(): Promise<void> {
  const previous = pendingApprovalCount
  try {
    const page = await api.getApprovals({ limit: 1 })
    pendingApprovalCount = page.pendingCount
    if (previous !== pendingApprovalCount && current !== 'approvals') render()
  } catch {
    // Keep the last known badge; the approvals page reports a visible API error.
  } finally {
    if (current !== 'approvals') {
      if (approvalBadgePollTimer !== undefined) window.clearTimeout(approvalBadgePollTimer)
      approvalBadgePollTimer = window.setTimeout(() => void refreshApprovalBadge(), 15_000)
    }
  }
}

async function refreshApprovals(cursor?: string): Promise<void> {
  const before = JSON.stringify({ approvals, pendingApprovalCount, approvalNextCursor, approvalHistory, approvalHistoryNextCursor, approvalError, approvalMessage, approvalSubmittingId })
  approvalLoading = true
  approvalError = ''
  if (!approvals && current === 'approvals') render()
  try {
    const [page, history] = await Promise.all([
      api.getApprovals({ limit: 1, ...(cursor ? { cursor } : {}) }),
      api.getApprovalHistory({ limit: 10 }),
    ])
    if (cursor) {
      approvals = [...(approvals ?? []), ...page.items]
      pendingApprovalCount = page.pendingCount
      approvalNextCursor = page.nextCursor
    } else {
      const previous = approvals ?? []
      const olderPagesLoaded = previous.length > page.items.length
      const freshIds = new Set(page.items.map((item) => item.id))
      approvals = [...page.items, ...previous.filter((item) => !freshIds.has(item.id))]
      pendingApprovalCount = page.pendingCount
      if (!olderPagesLoaded) approvalNextCursor = page.nextCursor
    }
    const previousHistory = approvalHistory ?? []
    const olderHistoryLoaded = previousHistory.length > history.items.length
    const freshHistoryIds = new Set(history.items.map((item) => item.id))
    approvalHistory = [...history.items, ...previousHistory.filter((item) => !freshHistoryIds.has(item.id))]
    if (!olderHistoryLoaded) approvalHistoryNextCursor = history.nextCursor
  } catch (error) {
    approvalError = error instanceof ApiClientError ? error.message : 'The approval API could not be reached.'
  } finally {
    approvalLoading = false
    const after = JSON.stringify({ approvals, pendingApprovalCount, approvalNextCursor, approvalHistory, approvalHistoryNextCursor, approvalError, approvalMessage, approvalSubmittingId })
    renderIfChanged('approvals', before, after)
    if (current === 'approvals') {
      if (approvalPollTimer !== undefined) window.clearTimeout(approvalPollTimer)
      approvalPollTimer = window.setTimeout(() => { approvalPollTimer = undefined; void refreshApprovals() }, 1_500)
    } else if (approvalPollTimer !== undefined) { window.clearTimeout(approvalPollTimer); approvalPollTimer = undefined; }
  }
}

async function loadApprovalHistory(cursor: string): Promise<void> {
  try {
    const page = await api.getApprovalHistory({ limit: 10, cursor })
    approvalHistory = [...(approvalHistory ?? []), ...page.items]
    approvalHistoryNextCursor = page.nextCursor
  } catch (error) {
    approvalError = error instanceof ApiClientError ? error.message : 'Approval history could not be loaded.'
  }
  render()
}

async function loadApprovalSnapshot(id: string): Promise<void> {
  if (approvalSnapshot?.loading) return
  approvalSnapshot = { id, content: '', loading: true, loaded: false }
  render()
  try {
    const parts: string[] = []
    let offsetBytes = 0
    let totalBytes = 0
    let expectedHash = ''
    for (let pageIndex = 0; pageIndex < 40; pageIndex++) {
      const page = await api.getApprovalContent(id, offsetBytes)
      if (page.offsetBytes !== offsetBytes) throw new Error('Approval snapshot page sequence is invalid.')
      parts.push(page.chunks.join(''))
      totalBytes = page.totalBytes
      expectedHash = page.sha256
      if (page.nextOffsetBytes === undefined) break
      if (page.nextOffsetBytes <= offsetBytes || pageIndex === 39) throw new Error('Approval snapshot is too large or its cursor did not advance.')
      offsetBytes = page.nextOffsetBytes
    }
    const content = parts.join('')
    const encoded = new TextEncoder().encode(content)
    if (encoded.byteLength !== totalBytes) throw new Error('The full approval snapshot is incomplete.')
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded)
    const actualHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    if (actualHash !== expectedHash) throw new Error('The full approval snapshot failed its integrity check.')
    approvalSnapshot = { id, content, loading: false, loaded: true, sha256: actualHash }
  } catch (error) {
    approvalSnapshot = {
      id, content: '', loading: false, loaded: false,
      error: error instanceof Error ? error.message : 'The full approval snapshot could not be loaded.',
    }
  }
  render()
}

async function loadTaskDiff(taskId: string, seq: number): Promise<void> {
  const key = `${taskId}:${seq}`
  if (taskDiffViews[key]?.loading || taskDiffViews[key]?.loaded) return
  taskDiffViews[key] = { loading: true, loaded: false }
  render()
  try {
    const parts: string[] = []
    let offsetBytes = 0
    let totalBytes = 0
    let expectedHash = ''
    let complete = false
    for (let pageIndex = 0; pageIndex < 40; pageIndex++) {
      const page = await api.getTaskDiff(taskId, seq, offsetBytes)
      if (page.offsetBytes !== offsetBytes) throw new Error('Task diff page sequence is invalid.')
      parts.push(page.content)
      totalBytes = page.totalBytes
      expectedHash = page.sha256
      if (page.nextOffsetBytes === undefined) {
        complete = true
        break
      }
      if (page.nextOffsetBytes <= offsetBytes || pageIndex === 39) throw new Error('Task diff is too large or its cursor did not advance.')
      offsetBytes = page.nextOffsetBytes
    }
    if (!complete) throw new Error('The full task diff could not be loaded within the page limit.')
    const content = parts.join('')
    const encoded = new TextEncoder().encode(content)
    if (encoded.byteLength !== totalBytes) throw new Error('The full task diff is incomplete.')
    const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded)
    const actualHash = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
    if (actualHash !== expectedHash) throw new Error('The full task diff failed its integrity check.')
    taskDiffViews[key] = { loading: false, loaded: true, content, sha256: actualHash }
  } catch (error) {
    taskDiffViews[key] = {
      loading: false, loaded: false,
      error: error instanceof Error ? error.message : 'The full task diff could not be loaded.',
    }
  }
  render()
}

async function handleApprovalDecision(id: string, expectedVersion: number, approve: boolean): Promise<void> {
  if (approve && !(approvalSnapshot && approvalSnapshot.id === id && approvalSnapshot.loaded)) {
    approvalError = 'Load and verify the full approval snapshot before approving.'
    render()
    return
  }
  approvalError = ''
  approvalMessage = ''
  approvalSubmittingId = id
  render()
  try {
    await api.resolveApproval({ id, expectedVersion, approve })
    approvals = (approvals ?? []).filter((item) => item.id !== id)
    if (approvalSnapshot?.id === id) approvalSnapshot = undefined
    approvalMessage = approve ? 'Approval recorded. The waiting task may continue.' : 'Denial recorded. The waiting tool call will be rejected.'
    await refreshApprovals()
  } catch (error) {
    const message = error instanceof ApiClientError ? error.message : 'The approval decision could not be saved.'
    await refreshApprovals()
    approvalError = message
  } finally {
    approvalSubmittingId = undefined
    render()
  }
}

function renderSessions(): string {
  if (capabilities && !capabilities.routes.sessions) return renderUnavailable('sessions')
  const rows = (sessions ?? []).map((session) =>
    '<button type="button" class="task-row ' + (sessionSelected?.sessionId === session.sessionId ? 'selected' : '') + '" data-session-select="' + escapeHtml(session.sessionId) + '">' +
      '<span class="task-row-main"><strong>' + escapeHtml(session.sessionId) + '</strong><small>' + session.eventCount + ' indexed events · ' + escapeHtml(new Date(session.updatedAt).toLocaleString()) + '</small></span>' +
      '<span class="pill">' + escapeHtml(session.lastEventType) + '</span></button>'
  ).join('')
  const events = (sessionEvents ?? []).map((event) =>
    '<li><div class="task-event-head"><strong>' + escapeHtml(event.type.replaceAll('.', ' / ')) + '</strong><time datetime="' + escapeHtml(event.ts) + '">' + escapeHtml(new Date(event.ts).toLocaleTimeString()) + '</time></div>' +
      '<p>' + escapeHtml(JSON.stringify(event.summary)) + '</p><small>Sequence ' + event.seq + (event.actor ? ' · ' + escapeHtml(event.actor) : '') + '</small>' +
      '<button class="button button-secondary button-small" type="button" data-session-fork-seq="' + event.seq + '"' + (event.seq >= 5000 || sessionSelected?.sourceComplete === false ? ' disabled' : '') + '>Fork from here</button></li>'
  ).join('')
  const detail = sessionSelected
    ? '<section class="panel task-detail"><div class="section-heading"><div><p class="eyebrow">SESSION DETAIL</p><h3>Session history</h3></div><span class="pill">' + sessionSelected.eventCount + ' indexed events</span></div>' +
      '<p><code>' + escapeHtml(sessionSelected.sessionId) + '</code></p>' +
      '<div class="memory-provenance"><span>Started ' + escapeHtml(new Date(sessionSelected.createdAt).toLocaleString()) + '</span><span>Last activity ' + escapeHtml(new Date(sessionSelected.updatedAt).toLocaleString()) + '</span></div>' +
      '<div class="memory-provenance"><span>Last sequence ' + sessionSelected.lastSeq + '</span><span>Last event ' + escapeHtml(sessionSelected.lastEventType) + '</span></div>' +
      '<button class="button button-primary" type="button" data-session-resume' + (sessionSelected.lastSeq >= 5000 || sessionSelected.sourceComplete === false ? ' disabled' : '') + '>Continue in a new session</button>' +
      (sessionSelected.sourceComplete === false ? '<p class="muted">The source log is still being indexed in bounded batches. Continue and fork actions stay disabled until the index reaches the source end.</p>' : '') + (sessionSelected.lastSeq >= 5000 ? '<p class="muted">A fork includes one origin event and is capped at 5,000 total events. Choose an earlier indexed event below.</p>' : '') +
      '<div class="section-heading task-timeline-heading"><div><p class="eyebrow">EVENT TRACE</p><h3>Indexed events</h3></div><span class="subtle">' + (sessionEvents?.length ?? 0) + ' loaded</span></div>' +
      (sessionEventsTruncatedBeforeSeq ? '<p class="muted">Older event metadata before sequence ' + (sessionEventsTruncatedBeforeSeq + 1) + ' has been pruned from the bounded index. The original session log remains the source of truth.</p>' : '') +
      (events ? '<ol class="task-timeline">' + events + '</ol>' : '<p class="muted">Loading session events…</p>') +
      (sessionEventsNextAfterSeq !== undefined ? '<button class="button button-secondary" type="button" data-session-events-next>Load next events</button>' : '') +
      '</section>'
    : '<section class="empty-state"><h3>Select a session</h3><p>Inspect its indexed event history, then continue from a bounded copy.</p></section>'
  return '<section class="page-intro"><p class="eyebrow">HARNESS / SESSIONS</p><h2>Sessions</h2><p class="muted">Browse the project-local indexed session catalog. Event pages contain safe metadata summaries, not raw prompts, tool inputs, outputs, or credentials. Continue and fork create a new session copy.</p></section>' +
    (sessionError ? '<section class="notice"><div><strong>Session catalog unavailable</strong><p>' + escapeHtml(sessionError) + '</p></div></section>' : '') +
    (sessionMessage ? '<section class="notice"><div><p>' + escapeHtml(sessionMessage) + '</p></div></section>' : '') +
    '<section class="task-layout"><section class="panel task-list"><div class="section-heading"><div><p class="eyebrow">01 / CATALOG</p><h3>Recent sessions</h3></div><span class="subtle">' + (sessions?.length ?? 0) + ' loaded</span></div>' +
    (sessionLoading && !sessions ? '<p class="muted">Loading sessions…</p>' : (rows || '<div class="empty-state"><h3>No indexed sessions yet</h3><p>Sessions created through the active UI profile will appear here after their first event.</p></div>')) +
    '<div class="memory-pagination">' + (sessionNextCursor ? '<button class="button button-secondary" type="button" data-session-next>Load next page</button>' : '<span class="subtle">End of session catalog</span>') + '</div>' +
    (sessionError && !sessions ? '<button class="button button-secondary" type="button" data-session-retry>Retry</button>' : '') +
    '</section>' + detail + '</section>'
}

async function refreshSessions(cursor?: string): Promise<void> {
  const before = JSON.stringify({ sessions, sessionNextCursor, sessionSelected, sessionEventsLength: sessionEvents?.length, sessionEventsLastSeq: sessionEvents?.[sessionEvents.length - 1]?.seq, sessionEventsNextAfterSeq, sessionEventsTruncatedBeforeSeq, sessionError, sessionMessage })
  sessionLoading = true
  sessionError = ''
  if (!sessions && current === 'sessions') render()
  try {
    const page = await api.getSessions({ limit: 25, ...(cursor ? { cursor } : {}) })
    if (cursor) {
      sessions = [...(sessions ?? []), ...page.items]
      sessionNextCursor = page.nextCursor
    } else {
      const previous = sessions ?? []
      const olderPagesLoaded = previous.length > page.items.length
      const freshIds = new Set(page.items.map((item) => item.sessionId))
      sessions = [...page.items, ...previous.filter((item) => !freshIds.has(item.sessionId))]
      if (!olderPagesLoaded) sessionNextCursor = page.nextCursor
    }
    if (sessionSelected) {
      const id = sessionSelected.sessionId
      sessionSelected = await api.getSession(id).catch(() => sessionSelected)
      if (!sessionEvents) {
        const events = await api.getSessionEvents(id, { limit: 25 })
        sessionEvents = events.items
        sessionEventsNextAfterSeq = events.nextAfterSeq
        sessionEventsTruncatedBeforeSeq = events.truncatedBeforeSeq
      } else if (sessionEventsNextAfterSeq === undefined && sessionEvents.length) {
        const events = await api.getSessionEvents(id, { limit: 25, afterSeq: sessionEvents[sessionEvents.length - 1]!.seq })
        sessionEvents = [...sessionEvents, ...events.items]
        sessionEventsNextAfterSeq = events.nextAfterSeq
        sessionEventsTruncatedBeforeSeq = events.truncatedBeforeSeq ?? sessionEventsTruncatedBeforeSeq
      }
    }
  } catch (error) {
    sessionError = error instanceof ApiClientError ? error.message : 'The session API could not be reached.'
  } finally {
    sessionLoading = false
    const after = JSON.stringify({ sessions, sessionNextCursor, sessionSelected, sessionEventsLength: sessionEvents?.length, sessionEventsLastSeq: sessionEvents?.[sessionEvents.length - 1]?.seq, sessionEventsNextAfterSeq, sessionEventsTruncatedBeforeSeq, sessionError, sessionMessage })
    renderIfChanged('sessions', before, after)
    if (current === 'sessions') {
      if (sessionPollTimer !== undefined) window.clearTimeout(sessionPollTimer)
      sessionPollTimer = window.setTimeout(() => { sessionPollTimer = undefined; void refreshSessions() }, 3_000)
    } else if (sessionPollTimer !== undefined) { window.clearTimeout(sessionPollTimer); sessionPollTimer = undefined; }
  }
}

async function selectSession(id: string): Promise<void> {
  sessionEvents = undefined
  sessionEventsNextAfterSeq = undefined
  sessionEventsTruncatedBeforeSeq = undefined
  try {
    sessionSelected = await api.getSession(id)
    const events = await api.getSessionEvents(id, { limit: 25 })
    sessionEvents = events.items
    sessionEventsNextAfterSeq = events.nextAfterSeq
    sessionEventsTruncatedBeforeSeq = events.truncatedBeforeSeq
    sessionError = ''
  } catch (error) {
    sessionError = error instanceof ApiClientError ? error.message : 'Session details could not be loaded.'
  }
  render()
}

async function loadSessionEvents(id: string, afterSeq: number): Promise<void> {
  try {
    const page = await api.getSessionEvents(id, { limit: 25, afterSeq })
    sessionEvents = [...(sessionEvents ?? []), ...page.items]
    sessionEventsNextAfterSeq = page.nextAfterSeq
    sessionEventsTruncatedBeforeSeq = page.truncatedBeforeSeq ?? sessionEventsTruncatedBeforeSeq
  } catch (error) {
    sessionError = error instanceof ApiClientError ? error.message : 'Session events could not be loaded.'
  }
  render()
}

async function forkSessionToTask(sessionId: string, atSeq?: number): Promise<void> {
  sessionError = ''
  try {
    const fork = atSeq === undefined ? await api.resumeSession(sessionId) : await api.forkSession(sessionId, atSeq)
    taskSessionId = fork.sessionId
    taskMessage = 'A new session was created from ' + fork.forkedFrom + ' through event ' + fork.atSeq + '. Enter the next task to continue in this copy.'
    router.navigate('tasks')
  } catch (error) {
    sessionError = error instanceof ApiClientError ? error.message : 'The session could not be forked.'
    render()
  }
}

function renderProjects(): string {
  if (capabilities && !capabilities.routes.projects) return renderUnavailable('projects')
  return '<section class="page-intro"><p class="eyebrow">HARNESS / PROJECTS</p><h2>Project explorer</h2><p class="muted">Browse the active project through the registered, read-only retrieval tools. Paths are confined to the project root and secret, Git-internal, dependency, and out-of-root files remain excluded by the retrieval service.</p></section>' +
    (projectError ? '<section class="notice"><div><strong>Project request failed</strong><p>' + escapeHtml(projectError) + '</p></div></section>' : '') +
    '<section class="panel project-overview"><div class="section-heading"><div><p class="eyebrow">01 / CURRENT PROJECT</p><h3>' + escapeHtml(currentProject?.name ?? 'Loading project…') + '</h3></div><span class="pill">' + escapeHtml(currentProject?.profile ?? 'coding') + '</span></div>' +
    '<div class="memory-provenance"><span>Project ID <code>' + escapeHtml(currentProject?.projectId ?? '…') + '</code></span><span>Retrieval ' + (currentProject?.retrieval ? 'available' : 'unavailable') + '</span></div></section>' +
    '<section class="task-layout"><section class="panel project-tool"><div class="section-heading"><div><p class="eyebrow">02 / FILE CATALOG</p><h3>List project files</h3></div></div>' +
    '<form id="project-files-form" class="setup-form"><label for="project-file-path">Directory (optional)</label><input id="project-file-path" name="path" maxlength="1024" placeholder="src/ or leave empty for project root"><button class="button button-primary" type="submit" ' + (projectLoading || !currentProject?.retrieval ? 'disabled' : '') + '>List files</button></form>' +
    (projectFiles ? '<p class="muted">Bounded listing · ' + escapeHtml(projectFiles.path) + '</p>' + (projectFiles.truncated ? '<p class="muted">The listing was clipped at the API response limit.</p>' : '') + '<pre class="task-output">' + escapeHtml(projectFiles.content) + '</pre>' : '<p class="muted">File listings appear here. Results are capped by the active retrieval service.</p>') +
    '</section><section class="panel project-tool"><div class="section-heading"><div><p class="eyebrow">03 / CODE SEARCH</p><h3>Search source code</h3></div></div>' +
    '<form id="project-search-form" class="setup-form"><label for="project-search-query">Search terms</label><input id="project-search-query" name="query" required maxlength="500" placeholder="function, class, symbol, or concept"><label for="project-search-path">Limit to directory (optional)</label><input id="project-search-path" name="path" maxlength="1024" placeholder="src/"><label for="project-search-k">Maximum results</label><select id="project-search-k" name="k"><option value="8">8</option><option value="12">12</option><option value="20">20</option></select><button class="button button-primary" type="submit" ' + (projectLoading || !currentProject?.retrieval ? 'disabled' : '') + '>Search code</button></form>' +
    (projectSearch ? '<p class="muted">Search: ' + escapeHtml(projectSearch.query) + ' · ' + projectSearch.k + ' results max · ' + escapeHtml(projectSearch.path) + '</p>' + (projectSearch.truncated ? '<p class="muted">The search result was clipped at the API response limit.</p>' : '') + '<pre class="task-output">' + escapeHtml(projectSearch.content) + '</pre>' : '<p class="muted">Search uses the active retrieval ranker. Semantic ranking is reported as unavailable when embeddings are not configured.</p>') +
    '</section></section>'
}

async function refreshProject(): Promise<void> {
  projectError = ''
  try {
    currentProject = await api.getCurrentProject()
  } catch (error) {
    projectError = error instanceof ApiClientError ? error.message : 'The project API could not be reached.'
  }
  render()
}

async function handleProjectFiles(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault()
  const path = String(new FormData(form).get('path') ?? '').trim()
  projectLoading = true
  projectError = ''
  render()
  try {
    projectFiles = await api.listProjectFiles(path || undefined)
  } catch (error) {
    projectError = error instanceof ApiClientError ? error.message : 'Project file listing failed.'
  } finally {
    projectLoading = false
    render()
    const field = app!.querySelector<HTMLInputElement>('#project-file-path')
    if (field) field.value = path
  }
}

async function handleProjectSearch(event: SubmitEvent, form: HTMLFormElement): Promise<void> {
  event.preventDefault()
  const data = new FormData(form)
  const query = String(data.get('query') ?? '')
  const path = String(data.get('path') ?? '').trim()
  const k = Number(data.get('k') ?? 8)
  projectLoading = true
  projectError = ''
  render()
  try {
    projectSearch = await api.searchProject(query, path || undefined, k)
  } catch (error) {
    projectError = error instanceof ApiClientError ? error.message : 'Project code search failed.'
  } finally {
    projectLoading = false
    render()
    const queryField = app!.querySelector<HTMLInputElement>('#project-search-query')
    const pathField = app!.querySelector<HTMLInputElement>('#project-search-path')
    const kField = app!.querySelector<HTMLSelectElement>('#project-search-k')
    if (queryField) queryField.value = query
    if (pathField) pathField.value = path
    if (kField) kField.value = String(k)
  }
}

function renderWorkspaces(): string {
  if (capabilities && !capabilities.routes.workspaces) return renderUnavailable('workspaces')
  const rows = (workspaces ?? []).map((workspace) =>
    '<button type="button" class="task-row ' + (workspaceSelected?.workspaceId === workspace.workspaceId ? 'selected' : '') + '" data-workspace-select="' + escapeHtml(workspace.workspaceId) + '">' +
      '<span class="task-row-main"><strong>' + escapeHtml(workspace.workspaceId) + '</strong><small>' + escapeHtml(workspace.provider) + ' · ' + escapeHtml(workspace.state) + '</small></span>' +
      '<span class="pill">' + escapeHtml(workspace.state) + '</span></button>'
  ).join('')
  const snapshots = (workspaceSnapshots ?? []).map((snapshot) =>
    '<article class="approval-history-row"><div><strong>' + escapeHtml(snapshot.snapshotId) + '</strong><span class="pill">' + snapshot.fileCount + ' files</span></div>' +
      '<p>' + snapshot.totalBytes.toLocaleString() + ' bytes · ' + snapshot.entryCount + ' entries</p>' +
      '<small>' + escapeHtml(new Date(snapshot.createdAt).toLocaleString()) + '</small><p><code>' + escapeHtml(snapshot.manifestSha256) + '</code></p></article>'
  ).join('')
  const detail = workspaceSelected
    ? '<section class="panel task-detail"><div class="section-heading"><div><p class="eyebrow">WORKSPACE DETAIL</p><h3>Lifecycle and lease</h3></div><span class="pill">' + escapeHtml(workspaceSelected.state) + '</span></div>' +
      '<div class="memory-provenance"><span>Provider ' + escapeHtml(workspaceSelected.provider) + '</span><span>Task ' + escapeHtml(workspaceSelected.taskId) + '</span></div>' +
      '<div class="memory-provenance"><span>Session ' + escapeHtml(workspaceSelected.sessionId) + '</span><span>Owner ' + escapeHtml(workspaceSelected.ownerId) + '</span></div>' +
      '<div class="memory-provenance"><span>Lease ' + escapeHtml(workspaceSelected.leaseId ?? 'not assigned') + '</span><span>Fence ' + (workspaceSelected.fencingToken ?? '—') + '</span></div>' +
      '<div class="memory-provenance"><span>Created ' + escapeHtml(new Date(workspaceSelected.createdAt).toLocaleString()) + '</span><span>Expires ' + escapeHtml(new Date(workspaceSelected.expiresAt).toLocaleString()) + '</span></div>' +
      '<section class="panel approval-history"><div class="section-heading"><div><p class="eyebrow">SNAPSHOT METADATA</p><h3>Snapshots</h3></div><span class="subtle">' + (workspaceSnapshots?.length ?? 0) + ' loaded</span></div>' +
      (snapshots || '<p class="muted">No persisted snapshot manifests are recorded for this workspace.</p>') + '</section>' +
      '<p class="muted">This view is read-only. Provider transfer, restore, conflict resolution, and atomic apply remain unavailable until a workspace provider advertises and passes those capabilities.</p></section>'
    : '<section class="empty-state"><h3>Select a workspace</h3><p>Inspect lifecycle state, lease fencing, and persisted snapshot metadata.</p></section>'
  return '<section class="page-intro"><p class="eyebrow">HARNESS / WORKSPACES</p><h2>Workspace control</h2><p class="muted">Read-only view of durable workspace sessions and validated snapshot manifests. No remote transfer or restore action is implied by stored metadata.</p></section>' +
    (workspaceError ? '<section class="notice"><div><strong>Workspace data unavailable</strong><p>' + escapeHtml(workspaceError) + '</p></div></section>' : '') +
    '<section class="task-layout"><section class="panel task-list"><div class="section-heading"><div><p class="eyebrow">01 / SESSIONS</p><h3>Workspace sessions</h3></div><span class="subtle">' + (workspaces?.length ?? 0) + ' loaded</span></div>' +
    (rows || '<div class="empty-state"><h3>No workspace sessions</h3><p>The active profile has no persisted workspace sessions. Transfer actions remain disabled.</p></div>') +
    '</section>' + detail + '</section>'
}

async function refreshWorkspaces(): Promise<void> {
  const before = JSON.stringify({ workspaces, workspaceSelected, workspaceSnapshots, workspaceError })
  workspaceError = ''
  try {
    workspaces = await api.getWorkspaces()
    if (workspaceSelected) {
      const id = workspaceSelected.workspaceId
      workspaceSelected = await api.getWorkspace(id)
      workspaceSnapshots = await api.getWorkspaceSnapshots(id)
    }
  } catch (error) {
    workspaceError = error instanceof ApiClientError ? error.message : 'The workspace API could not be reached.'
  } finally {
    const after = JSON.stringify({ workspaces, workspaceSelected, workspaceSnapshots, workspaceError })
    renderIfChanged('workspaces', before, after)
    if (current === 'workspaces') {
      if (workspacePollTimer !== undefined) window.clearTimeout(workspacePollTimer)
      workspacePollTimer = window.setTimeout(() => { workspacePollTimer = undefined; void refreshWorkspaces() }, 5_000)
    } else if (workspacePollTimer !== undefined) { window.clearTimeout(workspacePollTimer); workspacePollTimer = undefined; }
  }
}

async function selectWorkspace(id: string): Promise<void> {
  try {
    workspaceSelected = await api.getWorkspace(id)
    workspaceSnapshots = await api.getWorkspaceSnapshots(id)
    workspaceError = ''
  } catch (error) {
    workspaceError = error instanceof ApiClientError ? error.message : 'Workspace details could not be loaded.'
  }
  render()
}

function renderEvaluation(): string {
  if (capabilities && !capabilities.routes.evaluation) return renderUnavailable('evaluation')
  const readiness = evaluationReadiness
  const labels = readiness?.labels.map((item) =>
    '<tr><td><code>' + escapeHtml(item.sessionId) + '</code></td><td><span class="pill">' + escapeHtml(item.label) + '</span></td><td>' + (item.genuineSessionPresent ? 'Present' : 'Missing') + '</td><td>' + item.eventCount + '</td><td>' + (item.indexed ? 'Indexed' : 'Not indexed') + '</td></tr>'
  ).join('') ?? ''
  return '<section class="page-intro"><p class="eyebrow">HARNESS / EVALUATION</p><h2>Evaluation readiness</h2><p class="muted">Human-label provenance is a hard gate. This page reads owner labels and checks their session references; it never runs scorers or reveals scores.</p></section>' +
    (evaluationError ? '<section class="notice"><div><strong>Evaluation readiness unavailable</strong><p>' + escapeHtml(evaluationError) + '</p></div></section>' : '') +
    (readiness ? '<section class="panel evaluation-readiness"><div class="section-heading"><div><p class="eyebrow">01 / HUMAN EVIDENCE</p><h3>' + escapeHtml(readiness.status) + '</h3></div><span class="pill">' + (readiness.scoringEnabled ? 'Scoring enabled' : 'Scoring disabled') + '</span></div>' +
      '<div class="metric-grid"><article class="metric"><span class="metric-label">Owner labels</span><strong>' + readiness.totalLabels + ' / ' + readiness.minimumLabels + '</strong><small>Minimum required</small></article>' +
      '<article class="metric"><span class="metric-label">Good</span><strong>' + readiness.goodLabels + '</strong><small>Owner-labelled sessions</small></article>' +
      '<article class="metric"><span class="metric-label">Bad</span><strong>' + readiness.badLabels + '</strong><small>Both classes required</small></article>' +
      '<article class="metric"><span class="metric-label">Genuine sessions</span><strong>' + readiness.genuineSessions + ' / ' + readiness.totalLabels + '</strong><small>Session logs verified</small></article></div>' +
      (readiness.labelsTruncated ? '<p class="muted">Showing the first ' + readiness.labelsReturned + ' of ' + readiness.totalLabels + ' label records. Counts and provenance checks cover the full owner label file.</p>' : '') +
      '<p class="muted">' + escapeHtml(readiness.reason) + '</p><p class="muted">Labels SHA-256 (local observation, not commit verification): <code>' + escapeHtml(readiness.labelsSha256) + '</code></p>' +
      '<div class="table-scroll"><table class="data-table"><thead><tr><th>Session</th><th>Owner label</th><th>Log</th><th>Events</th><th>Index</th></tr></thead><tbody>' + (labels || '<tr><td colspan="5">No owner labels recorded.</td></tr>') + '</tbody></table></div>' +
      '</section>' : '<section class="empty-state"><h3>Loading evaluation readiness</h3><p>Checking owner-authored labels and genuine session references.</p></section>') +
    '<section class="panel evaluation-readiness"><div class="section-heading"><div><p class="eyebrow">02 / RUN HISTORY</p><h3>Durable evaluation runs</h3></div><span class="pill">Unavailable</span></div><div class="empty-state"><h3>No persisted run records</h3><p>The active EvalRunner profile does not provide a durable run-history store or score-detail API. Harness will not infer runs from session events or display fabricated scores. This panel remains unavailable until a provenance-bound run store is implemented and accepted.</p></div></section>' +
    '<section class="notice"><div><strong>03 / Scoring is intentionally unavailable</strong><p>The tracked evaluation label set is currently human-incomplete. Do not run or inspect scorer output until the owner has completed the D-109 label and provenance workflow. The host-side commit helper is disabled under D-117.</p></div></section>'
}

async function refreshEvaluation(): Promise<void> {
  evaluationError = ''
  try {
    evaluationReadiness = await api.getEvaluationReadiness()
  } catch (error) {
    evaluationError = error instanceof ApiClientError ? error.message : 'The evaluation readiness API could not be reached.'
  }
  render()
}

function renderExternalMemorySettings(): string {
  const s = externalMemoryStatus
  const status = s?.enabled === true ? 'Enabled' : s?.consented === true ? 'Consented, off' : s?.configured === true ? 'Saved, no consent' : 'Not configured'
  const test = externalMemoryTest
  const testResult = test?.ok === true ? '<div class="notice"><strong>Loopback test passed</strong><p>' + escapeHtml(String(test.transport ?? 'transport')) + ' · ' + escapeHtml(String(test.endpoint ?? 'endpoint')) + '</p><button class="button button-primary" type="button" data-external-memory-action="save">Save tested endpoint</button></div>' : test?.ok === false ? '<p class="notice">' + escapeHtml(String(test.error ?? 'Loopback test failed')) + '</p>' : ''
  if (!s?.configured) {
    return '<section class="panel settings-panel"><div class="section-heading"><div><p class="eyebrow">04 / EXTERNAL MEMORY</p><h3>External memory connection</h3></div><span class="pill">' + status + '</span></div>' +
      '<p class="muted">Optional. Only literal loopback endpoints are accepted. Project text stays local until you separately grant consent and enable the connection. Retrieved content is treated as untrusted.</p>' +
      '<form id="external-memory-test-form" class="setup-form">' +
      '<label class="setup-field"><span>Transport</span><select name="transport"><option value="agm-rest">AGM REST</option><option value="mcp-http">MCP Streamable HTTP</option></select></label>' +
      '<label class="setup-field"><span>Loopback endpoint</span><input name="endpoint" required maxlength="512" placeholder="http://127.0.0.1:8080/"></label>' +
      '<label class="setup-field"><span>API key (AGM required, MCP optional)</span><input name="apiKey" type="password" maxlength="4096" autocomplete="off"></label>' +
      '<label class="setup-field"><span>MCP search tool name</span><input name="searchTool" maxlength="64" placeholder="memory_search"></label>' +
      '<label class="setup-field"><span>MCP write tool name</span><input name="writeTool" maxlength="64" placeholder="memory_write"></label>' +
      '<button class="button button-primary" type="submit">Test loopback connection</button></form>' + testResult +
      (externalMemoryMessage ? '<p class="setup-message" role="status">' + escapeHtml(externalMemoryMessage) + '</p>' : '') + '</section>'
  }
  return '<section class="panel settings-panel"><div class="section-heading"><div><p class="eyebrow">04 / EXTERNAL MEMORY</p><h3>External memory connection</h3></div><span class="pill">' + status + '</span></div>' +
    '<div class="memory-provenance"><span>' + escapeHtml(String(s.transport ?? 'transport')) + '</span><span>' + escapeHtml(String(s.endpoint ?? 'endpoint')) + '</span></div>' +
    '<div class="memory-provenance"><span>Credential ' + (s.apiKeyStored === true ? 'stored' : 'not stored') + '</span><span>Separate consent ' + (s.consented === true ? 'granted' : 'not granted') + '</span><span>Automatic task summaries ' + (s.autoWriteSummaries === true ? 'on' : 'off') + '</span></div>' +
    '<p class="muted">AGM REST is used first. MCP exposes only the mapped search and write tools. MCP stdio is not supported.</p>' +
    '<div class="setup-actions">' +
    (s.consented === true ? '<button class="button button-secondary" type="button" data-external-memory-action="revoke">Revoke consent</button>' : '<button class="button button-primary" type="button" data-external-memory-action="grant">Grant external-memory consent</button>') +
    (s.enabled === true ? '<button class="button button-secondary" type="button" data-external-memory-action="disable">Disable</button>' : '<button class="button button-secondary" type="button" data-external-memory-action="enable" ' + (s.consented === true ? '' : 'disabled') + '>Enable</button>') +
    '<button class="button button-secondary" type="button" data-external-memory-action="auto-write" data-enabled="' + (s.autoWriteSummaries === true ? 'false' : 'true') + '" ' + (s.enabled === true ? '' : 'disabled') + '>' + (s.autoWriteSummaries === true ? 'Disable task summaries' : 'Enable task summaries') + '</button>' +
    '<button class="button button-danger" type="button" data-external-memory-action="remove">Remove connection</button></div>' +
    (s.lastTestedAt ? '<p class="muted">Last tested ' + escapeHtml(String(s.lastTestedAt)) + '</p>' : '') +
    (externalMemoryMessage ? '<p class="setup-message" role="status">' + escapeHtml(externalMemoryMessage) + '</p>' : '') + '</section>'
}

function renderSettings(): string {
  const requestDay = budgets?.status?.requests.day
  const tokenDay = budgets?.status?.tokens.day
  const rate = doctor?.rateLimit
  return '<section class="page-intro"><p class="eyebrow">HARNESS / SETTINGS</p><h2>Security and runtime settings</h2><p class="muted">Read-only status for provider binding, project egress consent, budgets, credentials, and local diagnostics. Changes to provider credentials and consent are handled in Setup.</p></section>' +
    '<section class="panel settings-panel"><div class="section-heading"><div><p class="eyebrow">01 / PROVIDER</p><h3>Provider binding</h3></div><span class="pill">' + (providerSetup?.registered ? 'Registered' : 'Not registered') + '</span></div>' +
    '<div class="memory-provenance"><span>Stored credential ' + (providerSetup?.stored ? 'Present' : 'Absent') + '</span><span>Binding consent ' + (providerSetup?.bindingConsent ? 'Granted' : 'Not granted') + '</span></div>' +
    '<div class="memory-provenance"><span>Provider ' + escapeHtml(providerSetup?.provider ?? 'none') + '</span><span>Host ' + escapeHtml(providerSetup?.host ?? 'none') + '</span></div></section>' +
    '<section class="panel settings-panel"><div class="section-heading"><div><p class="eyebrow">02 / MODEL EGRESS</p><h3>Project consent</h3></div><span class="pill">' + (egress?.consented ? 'Consented' : 'Blocked') + '</span></div>' +
    '<p class="muted">Allowed provider hosts: ' + escapeHtml(egress?.allowedHosts.join(', ') || 'none') + '</p><p class="muted">Sandbox egress is separate from model-provider egress.</p></section>' +
    '<section class="panel settings-panel"><div class="section-heading"><div><p class="eyebrow">03 / BUDGETS</p><h3>Daily usage</h3></div><span class="pill">' + (budgets?.configured ? 'Configured' : 'Not configured') + '</span></div>' +
    '<div class="memory-provenance"><span>Requests used ' + (requestDay?.used ?? 0) + '</span><span>Soft limit ' + (requestDay?.soft ?? 'none') + '</span><span>Hard limit ' + (requestDay?.hard ?? 'none') + '</span></div>' +
    '<div class="memory-provenance"><span>Tokens used ' + (tokenDay?.used ?? 0) + '</span><span>Soft limit ' + (tokenDay?.soft ?? 'none') + '</span><span>Hard limit ' + (tokenDay?.hard ?? 'none') + '</span></div></section>' +
    renderExternalMemorySettings() +
    '<section class="panel settings-panel"><div class="section-heading"><div><p class="eyebrow">05 / DIAGNOSTICS</p><h3>Runtime health</h3></div><span class="pill">' + escapeHtml(health) + '</span></div>' +
    '<div class="memory-provenance"><span>Credential source ' + escapeHtml(doctor?.credentials.active ?? 'unresolved') + '</span><span>Providers ' + (doctor?.providers.length ?? 0) + '</span></div>' +
    '<div class="memory-provenance"><span>Rate limit ' + (rate ? rate.perMinute + '/minute' : 'unavailable') + '</span><span>Concurrent ' + (rate?.maxConcurrent ?? '—') + '</span><span>Pending ' + (rate?.pending ?? '—') + '</span></div>' +
    '<p class="muted">' + escapeHtml(healthDetail) + '</p><button class="button button-primary" type="button" data-settings-setup>Open provider and consent setup</button></section>' +
    '<section class="panel settings-panel security-panel"><div class="section-heading"><div><p class="eyebrow">06 / SECURITY</p><h3>Local server protections</h3></div><span class="pill">Local only</span></div>' +
    '<ul class="security-list">' +
    '<li><span>Loopback-only binding and exact Host validation</span><strong>On</strong></li>' +
    '<li><span>Same-origin bootstrap and process token on all other API routes; same-origin mutation checks</span><strong>On</strong></li>' +
    '<li><span>No CORS support</span><strong>On</strong></li>' +
    '<li><span>Request rate, concurrency, body, query, and response limits</span><strong>On</strong></li>' +
    '<li><span>Server-side input validation and bounded response sanitization</span><strong>On</strong></li>' +
    '<li><span>Secret redaction before API serialization</span><strong>On</strong></li>' +
    '<li><span>Content Security Policy, frame denial, no-store, and nosniff headers</span><strong>On</strong></li>' +
    '<li><span>Path traversal checks and symlink-safe file access</span><strong>On</strong></li>' +
    '<li><span>Task and approval stores use parameterized SQL with project and owner scope</span><strong>On</strong></li>' +
    '<li><span>Mutation token kept in memory, not browser storage</span><strong>On</strong></li>' +
    '<li><span>Remote model egress restricted by an explicit host allowlist</span><strong>On</strong></li>' +
    '</ul><p class="muted">This is a single-user local application. Loopback and same-origin controls are not account authentication or tenant isolation. HTTPS, account MFA, password reset, CAPTCHA, payment security, webhook signatures, private object buckets, and multi-tenant row-level security are outside the current product boundary. Do not expose this server as a hosted or LAN service without a separate security design.</p></section>'
}

function renderNotFound(): string {
  return `
    <section class="page-intro"><p class="eyebrow">HARNESS / ROUTE</p><h2>Page not found</h2><p class="muted">This URL does not match a Harness UI route.</p></section>
    <section class="empty-state"><h3>Unknown route</h3><p>The requested path was not silently redirected to Overview.</p><a class="primary-link" href="/" data-route="overview">Go to Overview</a></section>`;
}

function renderIfChanged(route: string, before: string, after: string): void {
  if (current === route && before !== after) render()
}

function render(): void {
  const selected = nav.find((item) => item.id === current);
  const title = selected?.label ?? 'Not found';
  document.title = `${title} · Harness`;
  const content = current === 'overview' ? renderOverview()
    : current === 'setup' ? '<div id="local-mount"></div>' + renderSetup()
    : current === 'skills' ? '<div id="skills-mount"></div>'
    : current === 'guide' ? renderGuide(hosted)
    : current === 'chat' ? '<div id="chat-mount"></div>'
    : current === 'memory' ? renderMemory()
    : current === 'tasks' ? renderTasks()
    : current === 'approvals' ? renderApprovals()
    : current === 'sessions' ? renderSessions()
    : current === 'projects' ? renderProjects()
    : current === 'workspaces' ? renderWorkspaces()
    : current === 'evaluation' ? renderEvaluation()
    : current === 'settings' ? '<div id="settings-mount"></div>' + renderSettings()
    : current === 'tools' ? renderTools()
    : current === 'not-found' ? renderNotFound()
    : renderUnavailable(current);
  app!.innerHTML = `
    <a class="skip-link" href="#main-content">Skip to content</a>
    <div class="shell shell-${escapeHtml(current)}">
      <aside class="sidebar">
        <a class="brand" href="/" data-route="chat"><span class="brand-mark">H</span><span>Harness<small>LOCAL AGENT PLATFORM</small></span></a>
        <button class="mobile-nav-toggle" type="button" aria-controls="main-navigation" aria-expanded="false">Menu</button>
        <button type="button" class="nav-link sidebar-button new-chat" data-new-chat>+ New chat</button>
        <nav id="main-navigation" data-open="false" aria-label="Main navigation">${navLink(nav.find((item) => item.id === 'chat')!)}</nav>
        <p class="sidebar-label">Recent chats</p>
        <div id="history-mount" class="history-mount"></div>
        <div class="sidebar-bottom">${navLink(nav.find((item) => item.id === 'guide')!)}<button type="button" class="nav-link sidebar-button" data-open-settings>Settings</button><div class="runtime-card"><span class="runtime-indicator ${health}"></span><div><strong>Local runtime</strong><small>${statusLabel()}</small></div></div></div>
      </aside>
      <main id="main-content" class="main" tabindex="-1">
        <h1 class="sr-only">${escapeHtml(title)}</h1>
        <header class="topbar"><div class="breadcrumb"><span>Harness</span><span aria-hidden="true">/</span><strong>${escapeHtml(title)}</strong></div><div class="top-actions"><span class="connection" role="status" aria-live="polite" aria-atomic="true"><i class="${health}" aria-hidden="true"></i>${statusLabel()}</span></div></header>
        <div class="content">${content}</div>
        <footer><span>Harness · local-first agent runtime</span><span>Governed task and approval controls</span></footer>
      </main>
    </div>`;
  const mobileNavToggle = app!.querySelector<HTMLButtonElement>('.mobile-nav-toggle')
  const mobileNavigation = app!.querySelector<HTMLElement>('#main-navigation')
  mobileNavToggle?.addEventListener('click', () => {
    const expanded = mobileNavToggle.getAttribute('aria-expanded') === 'true'
    mobileNavToggle.setAttribute('aria-expanded', String(!expanded))
    if (mobileNavigation) mobileNavigation.dataset.open = String(!expanded)
  })

  applyTheme(theme)
  // The hosted copy has no server behind it: show the guide and make no API calls.
  if (hosted) return
  settingsDialog ??= createSettingsDialog({
    api,
    links: nav.filter((item) => !['chat', 'guide'].includes(item.id)),
    navigate: (id) => router.navigate(id as Parameters<typeof router.navigate>[0]),
    modelsChanged: async () => { providers = (await api.getProviders().catch(() => undefined))?.providers ?? providers },
    getTheme: () => theme,
    setTheme: (next) => { theme = next; applyTheme(theme) },
  })
  app!.querySelector('[data-open-settings]')?.addEventListener('click', () => settingsDialog!.open())
  chat ??= createChat(api, () => { router.navigate('setup') }, () => { if (current !== 'chat') router.navigate('chat') });
  applyTheme(theme)
  app!.querySelector('#skills-mount')?.append(skillsPanel ??= createSkillsPanel(api));
  app!.querySelector('#chat-mount')?.append(chat.root);
  app!.querySelector('#history-mount')?.append(chat.history);
  app!.querySelector('[data-new-chat]')?.addEventListener('click', () => chat!.newChat());
  // Reload the model list and recent chats only when the screen changes, not on every repaint.
  if (refreshedRoute !== current) { refreshedRoute = current; void chat.refresh() }
  app!.querySelector('#settings-mount')?.append(settingsPanel ??= createSettingsPanel(api));
  app!.querySelector('#local-mount')?.append(localSetup ??= createLocalSetup(api, async () => {
    providers = (await api.getProviders().catch(() => undefined))?.providers ?? providers
  }));
  app!.querySelectorAll<HTMLElement>('[data-route]').forEach((element) => {
    element.addEventListener('click', (event) => {
      if (event instanceof MouseEvent && (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0)) return;
      event.preventDefault();
      const target = element.dataset.route;
      if (target) router.navigate(target);
    });
  });
  app!.querySelector<HTMLFormElement>('#memory-filter-form')?.addEventListener('submit', (event) => { void handleMemoryFilter(event as SubmitEvent, event.currentTarget as HTMLFormElement); });
  app!.querySelector<HTMLButtonElement>('[data-memory-clear]')?.addEventListener('click', () => { memoryFilters = {}; memoryEpisodes = undefined; memoryNextCursor = undefined; void refreshMemory(); });
  app!.querySelector<HTMLButtonElement>('[data-memory-next]')?.addEventListener('click', () => {
    if (memoryNextCursor && !memoryLoading) void refreshMemory(memoryNextCursor);
  });
  app!.querySelector<HTMLButtonElement>('[data-memory-retry]')?.addEventListener('click', () => { void refreshMemory(); });
  app!.querySelector<HTMLButtonElement>('[data-task-next]')?.addEventListener('click', () => { if (taskNextCursor && !taskLoading) void refreshTasks(taskNextCursor); });
  app!.querySelector<HTMLButtonElement>('[data-task-retry]')?.addEventListener('click', () => { taskError = ''; void refreshTasks(); });
  app!.querySelector<HTMLTextAreaElement>('#task-prompt')?.addEventListener('input', (event) => { taskPromptDraft = (event.currentTarget as HTMLTextAreaElement).value; });
  app!.querySelector<HTMLSelectElement>('#task-provider')?.addEventListener('change', (event) => { taskProviderDraft = (event.currentTarget as HTMLSelectElement).value; });
  app!.querySelector<HTMLFormElement>('#task-create-form')?.addEventListener('submit', (event) => { void handleTaskCreate(event as SubmitEvent, event.currentTarget as HTMLFormElement); });
  app!.querySelectorAll<HTMLElement>('[data-task-select]').forEach((element) => element.addEventListener('click', () => { void selectTask(element.dataset.taskSelect ?? ''); }));
  app!.querySelector<HTMLButtonElement>('[data-task-revert]')?.addEventListener('click', () => { if (taskSelected) void handleTaskRevert(taskSelected); });
  app!.querySelector<HTMLButtonElement>('[data-task-cancel]')?.addEventListener('click', () => { if (taskSelected) void handleTaskCancel(taskSelected); });
  app!.querySelector<HTMLButtonElement>('[data-task-events-next]')?.addEventListener('click', () => { if (taskSelected && taskEventsNextAfterSeq !== undefined) void loadTaskEvents(taskSelected.id, taskEventsNextAfterSeq); });
  app!.querySelectorAll<HTMLElement>('[data-task-diff-load]').forEach((element) => element.addEventListener('click', () => { const taskId = element.dataset.taskId ?? ''; const seq = Number(element.dataset.taskDiffSeq); if (taskId && Number.isSafeInteger(seq) && seq > 0) void loadTaskDiff(taskId, seq); }));
  app!.querySelector<HTMLButtonElement>('[data-approval-next]')?.addEventListener('click', () => { if (approvalNextCursor && !approvalLoading) void refreshApprovals(approvalNextCursor); });
  app!.querySelectorAll<HTMLElement>('[data-approval-content-load]').forEach((element) => element.addEventListener('click', () => { void loadApprovalSnapshot(element.dataset.approvalContentLoad ?? ''); }));
  app!.querySelector<HTMLButtonElement>('[data-approval-history-next]')?.addEventListener('click', () => { if (approvalHistoryNextCursor && !approvalLoading) void loadApprovalHistory(approvalHistoryNextCursor); });
  app!.querySelector<HTMLButtonElement>('[data-approval-retry]')?.addEventListener('click', () => { void refreshApprovals(); });
  app!.querySelector<HTMLButtonElement>('[data-session-next]')?.addEventListener('click', () => { if (sessionNextCursor && !sessionLoading) void refreshSessions(sessionNextCursor); });
  app!.querySelector<HTMLButtonElement>('[data-session-retry]')?.addEventListener('click', () => { void refreshSessions(); });
  app!.querySelectorAll<HTMLElement>('[data-session-select]').forEach((element) => element.addEventListener('click', () => { void selectSession(element.dataset.sessionSelect ?? ''); }));
  app!.querySelector<HTMLButtonElement>('[data-session-resume]')?.addEventListener('click', () => { if (sessionSelected) void forkSessionToTask(sessionSelected.sessionId); });
  app!.querySelectorAll<HTMLElement>('[data-session-fork-seq]').forEach((element) => element.addEventListener('click', () => { if (sessionSelected) void forkSessionToTask(sessionSelected.sessionId, Number(element.dataset.sessionForkSeq)); }));
  app!.querySelector<HTMLButtonElement>('[data-session-events-next]')?.addEventListener('click', () => { if (sessionSelected && sessionEventsNextAfterSeq !== undefined) void loadSessionEvents(sessionSelected.sessionId, sessionEventsNextAfterSeq); });
  app!.querySelector<HTMLFormElement>('#project-files-form')?.addEventListener('submit', (event) => { void handleProjectFiles(event as SubmitEvent, event.currentTarget as HTMLFormElement); });
  app!.querySelector<HTMLFormElement>('#project-search-form')?.addEventListener('submit', (event) => { void handleProjectSearch(event as SubmitEvent, event.currentTarget as HTMLFormElement); });
  app!.querySelectorAll<HTMLElement>('[data-workspace-select]').forEach((element) => element.addEventListener('click', () => { void selectWorkspace(element.dataset.workspaceSelect ?? ''); }));
  app!.querySelector<HTMLButtonElement>('[data-settings-setup]')?.addEventListener('click', () => router.navigate('setup'));
  app!.querySelectorAll<HTMLElement>('[data-approval-action]').forEach((element) => element.addEventListener('click', () => { void handleApprovalDecision(element.dataset.approvalId ?? '', Number(element.dataset.approvalVersion), element.dataset.approvalAction === 'approve'); }));
  app!.querySelectorAll<HTMLElement>('[data-external-memory-action]').forEach((element) => { element.addEventListener('click', () => { void handleExternalMemoryAction(element); }); });
  app!.querySelector<HTMLFormElement>('#external-memory-test-form')?.addEventListener('submit', (event) => { void handleExternalMemoryTest(event as SubmitEvent, event.currentTarget as HTMLFormElement); });
  app!.querySelectorAll<HTMLElement>('[data-model-pool-action]').forEach((element) => {
    element.addEventListener('click', () => { void handleModelPoolAction(element); });
  });
  app!.querySelector<HTMLFormElement>('#model-pool-settings-form')?.addEventListener('submit', (event) => {
    void handleModelPoolSettingsSave(event as SubmitEvent, event.currentTarget as HTMLFormElement);
  });
  app!.querySelector<HTMLFormElement>('#model-pool-test-form')?.addEventListener('submit', (event) => {
    void handleModelPoolTest(event as SubmitEvent, event.currentTarget as HTMLFormElement);
  });
  app!.querySelector<HTMLFormElement>('#model-pool-save-form')?.addEventListener('submit', (event) => {
    void handleModelPoolSave(event as SubmitEvent, event.currentTarget as HTMLFormElement);
  });
  app!.querySelector<HTMLFormElement>('#provider-test-form')?.addEventListener('submit', (event) => {
    void handleProviderTest(event as SubmitEvent, event.currentTarget as HTMLFormElement);
  });
  app!.querySelector<HTMLFormElement>('#provider-save-form')?.addEventListener('submit', (event) => {
    void handleProviderSave(event as SubmitEvent, event.currentTarget as HTMLFormElement);
  });
  app!.querySelectorAll<HTMLElement>('[data-setup-action]').forEach((element) => {
    element.addEventListener('click', (event) => { void handleSetupAction(event, element.dataset.setupAction ?? ''); });
  });

}

function navLink(item: typeof nav[number]): string {
  const active = current === item.id;
  const badge = item.id === 'approvals' && pendingApprovalCount > 0 ? ` <span class="nav-count" aria-label="${pendingApprovalCount} pending approvals">${pendingApprovalCount > 99 ? '99+' : pendingApprovalCount}</span>` : '';
  return `<a class="nav-link ${active ? 'active' : ''}" href="${item.path}" data-route="${item.id}"${active ? ' aria-current="page"' : ''}>${item.label}${badge}</a>`;
}

async function checkHealth(): Promise<void> {
  const healthCheck = api.getHealth().then(() => {
    health = 'reachable';
    healthDetail = 'The health endpoint responded. Feature availability is not implied.';
  }).catch((error: unknown) => {
    if (error instanceof ApiClientError && error.kind === 'http') {
      health = 'http-error';
      healthDetail = `Health endpoint returned HTTP ${error.status ?? 'error'}.`;
    } else if (error instanceof ApiClientError && error.kind === 'invalid-response') {
      health = 'invalid-response';
      healthDetail = error.message;
    } else {
      health = 'offline';
      healthDetail = error instanceof ApiClientError ? error.message : 'The local health endpoint could not be reached.';
    }
  });

  const providerSetupCheck = api.getProviderSetup().then((snapshot) => { providerSetup = snapshot; }).catch(() => { providerSetup = undefined; });
  const modelPoolCheck = api.getModelPool().then((response) => {
    if (response && typeof response === 'object' && 'data' in response && (response as { data: unknown }).data && typeof (response as { data: unknown }).data === 'object') {
      modelPoolSnapshot = (response as { data: Record<string, unknown> }).data;
    }
  }).catch(() => { modelPoolSnapshot = undefined; });

  const capabilityCheck = api.getCapabilities().then((snapshot) => {
    capabilities = snapshot;
  }).catch(() => {
    capabilities = undefined;
  });

  const providerCheck = api.getProviders().then((snapshot) => { providers = snapshot.providers; }).catch(() => { providers = undefined; });
  const toolCheck = api.getTools().then((snapshot) => { tools = snapshot.tools; }).catch(() => { tools = undefined; });
  const toolActivityCheck = api.getToolActivity().then((snapshot) => { toolActivity = snapshot.entries; }).catch(() => { toolActivity = undefined; });
  const egressCheck = api.getEgress().then((snapshot) => { egress = snapshot; }).catch(() => { egress = undefined; });
  const budgetCheck = api.getBudgets().then((snapshot) => { budgets = snapshot; }).catch(() => { budgets = undefined; });
  const doctorCheck = api.getDoctor().then((snapshot) => { doctor = snapshot; }).catch(() => { doctor = undefined; });

  await Promise.all([healthCheck, capabilityCheck, providerCheck, toolCheck, toolActivityCheck, egressCheck, budgetCheck, providerSetupCheck, modelPoolCheck, doctorCheck]);
  render();
}

window.addEventListener('popstate', () => router.syncFromLocation());

if (hosted) {
  router.navigate('guide')
  render()
} else {
  enterRoute(current);
  if (current !== 'settings') void checkHealth();
}
