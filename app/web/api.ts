export type ApiErrorCode =
  | 'invalid_request'
  | 'forbidden'
  | 'conflict'
  | 'not_found'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'too_many_requests'
  | 'internal_error'

export type ApiClientErrorKind = 'network' | 'timeout' | 'http' | 'invalid-response'

export class ApiClientError extends Error {
  override name = 'ApiClientError'
  constructor(
    readonly kind: ApiClientErrorKind,
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message)
  }
}

export interface HealthResponse {
  status: 'ok'
  apiVersion: 1
}

export interface CapabilitySnapshot {
  profile: string
  projectId: string
  services: Record<string, boolean>
  routes: Record<string, boolean>
}

export interface EvaluationLabel {
  sessionId: string; label: 'good' | 'bad'; genuineSessionPresent: boolean; eventCount: number; indexed: boolean;
}
export interface EvaluationReadiness {
  status: 'blocked-human' | 'awaiting-owner-provenance-commit'; totalLabels: number; goodLabels: number; badLabels: number;
  genuineSessions: number; minimumLabels: number; hasBothClasses: boolean; allSessionsPresent: boolean;
  labelsSha256: string; scoringEnabled: false; reason: string; labelsReturned: number; labelsTruncated: boolean; labels: EvaluationLabel[];
}

export interface WorkspaceSession {
  workspaceId: string; projectId: string; taskId: string; sessionId: string; provider: string; ownerId: string;
  state: 'creating' | 'ready' | 'transferring' | 'running' | 'closing' | 'closed' | 'failed' | 'unknown';
  leaseId?: string; fencingToken?: number; createdAt: string; expiresAt: string;
}
export interface WorkspaceSnapshotSummary {
  snapshotId: string; createdAt: string; totalBytes: number; manifestSha256: string; entryCount: number; fileCount: number;
}

export interface CurrentProject { projectId: string; name: string; profile: string; retrieval: boolean }
export interface ProjectContent { path: string; content: string; truncated: boolean; bounded: true }
export interface ProjectSearchResult extends ProjectContent { query: string; k: number }

export interface IndexedSession { sessionId: string; createdAt: string; updatedAt: string; lastSeq: number; eventCount: number; lastEventType: string; sourceComplete?: boolean }
export interface SessionPage { items: IndexedSession[]; nextCursor?: string }
export interface SessionEvent { seq: number; ts: string; type: string; actor?: string; summary: Record<string, string | number | boolean | null> }
export interface SessionEventPage { items: SessionEvent[]; nextAfterSeq?: number; truncatedBeforeSeq?: number }
export interface SessionForkResult { sessionId: string; forkedFrom: string; atSeq: number; session: IndexedSession }

export interface ProviderSnapshot { providers: string[] }
export interface ToolSummary { name: string; description: string; actionClass: string }
export interface ToolSnapshot { tools: ToolSummary[] }
export interface ToolActivityEntry {
  timestamp: string
  tool: string
  actionClass?: 'read-only' | 'sandbox-write' | 'real-fs-write' | 'external-side-effect'
  outcome: 'success' | 'failure'
  errorKind?: 'unknown_tool' | 'invalid_input' | 'denied' | 'execution' | 'output'
}
export interface ToolActivitySnapshot { entries: ToolActivityEntry[] }
export interface EgressSnapshot { projectId: string; consented: boolean; decidedAt?: string; allowedHosts: string[] }
export interface BudgetScopeSnapshot { used: number; soft?: number; hard?: number; softBreached: boolean; hardBreached: boolean }
export interface RateLimitSnapshot {
  perMinute: number
  requestsInWindow?: number
  remainingInWindow?: number
  perDay?: number
  remainingToday?: number
  maxConcurrent: number
  maxPending: number
  inFlight: number
  pending: number
  shared: boolean
}
export interface DoctorSnapshot {
  budgets: { configured: boolean; status?: BudgetSnapshot['status'] }
  credentials: { active: 'keychain' | 'file' | 'unresolved' }
  egress: EgressSnapshot
  providers: string[]
  rateLimit: RateLimitSnapshot | null
}
export interface ProviderSetupStatus {
  stored: boolean
  saved: boolean
  active: boolean
  registered: boolean
  provider?: 'openai' | 'openrouter'
  host?: string
  model?: string
  bindingConsent: boolean
  projectConsent: boolean
  allowedHosts: string[]
  activeRemoteProviders: string[]
  lastTestedAt?: string
  lastTestLatencyMs?: number
  restartRequired: boolean
}
export interface ProviderTestResponse {
  ok: boolean
  provider: 'openai' | 'openrouter'
  host: string
  model: string
  testId?: string
  latencyMs?: number
  error?: { kind: string; message: string }
}
export interface ProviderSaveResponse { saved: true; provider: 'openai' | 'openrouter'; host: string; model: string; restartRequired: boolean }
export interface MemoryEpisodeItem {
  id: string
  ts: string
  sessionId: string
  agentId: string
  task: string
  approach: string
  result: string
  outcome: 'done' | 'max_steps' | 'error'
  lesson: string | null
  fromSeq: number
  toSeq: number
  steps: number
  toolCalls: number
}
export interface MemoryEpisodePage { items: MemoryEpisodeItem[]; nextCursor?: string }
export interface MemoryCompactionSnapshot {
  available: boolean
  scope: string
  lastRun: null | { ts: string; status: 'completed' | 'failed'; error?: string; examined?: number; promoted?: number; failed?: number; dryRun?: boolean }
}

export interface BudgetSnapshot {
  configured: boolean
  status?: {
    requests: Record<'task' | 'session' | 'day', BudgetScopeSnapshot>
    tokens: Record<'task' | 'session' | 'day', BudgetScopeSnapshot>
  }
}

export type TaskStatus = 'queued' | 'running' | 'waiting_approval' | 'cancel_requested' | 'completed' | 'failed' | 'cancelled' | 'interrupted'
export interface TaskRecord {
  id: string
  projectId: string
  sessionId: string
  status: TaskStatus
  prompt: string
  promptTruncated?: boolean
  resultTruncated?: boolean
  errorTruncated?: boolean
  provider?: string
  model?: string
  result?: string
  error?: string
  createdAt: string
  updatedAt: string
  version: number
}
export interface TaskPage { items: TaskRecord[]; nextCursor?: string }
export interface TaskTimelineEvent { seq: number; ts: string; type: string; actor?: string; summary: Record<string, string | number | boolean | null> }
export interface TaskTimelinePage { items: TaskTimelineEvent[]; nextAfterSeq?: number }
export interface TaskDiffPage { taskId: string; seq: number; offsetBytes: number; totalBytes: number; sha256: string; content: string; nextOffsetBytes?: number }
export interface ApprovalItem {
  id: string
  sessionId: string
  actor?: string
  tool: string
  actionClass: string
  reason: string
  inputBytes: number
  score?: number
  requestedAt: string
  status: 'pending'
  expiresAt: string
  version: number
}
export interface ApprovalPage { items: ApprovalItem[]; pendingCount: number; nextCursor?: string }
export interface ApprovalContentPage { id: string; offsetBytes: number; totalBytes: number; sha256: string; chunks: string[]; nextOffsetBytes?: number }
export interface ApprovalHistoryItem {
  id: string; sessionId: string; tool: string; actionClass: string; reason: string; requestedAt: string;
  status: 'approved' | 'denied' | 'expired'; expiresAt: string; version: number;
  decision?: { approve: boolean; by: string; note?: string; decidedAt: string }
}
export interface ApprovalHistoryPage { items: ApprovalHistoryItem[]; nextCursor?: string }

export interface ApiClient {
  getHealth(): Promise<HealthResponse>
  getCapabilities(): Promise<CapabilitySnapshot>
  getProviders(): Promise<ProviderSnapshot>
  getTools(): Promise<ToolSnapshot>
  getToolActivity(): Promise<ToolActivitySnapshot>
  getEgress(): Promise<EgressSnapshot>
  getBudgets(): Promise<BudgetSnapshot>
  getDoctor(): Promise<DoctorSnapshot>
  getMemoryEpisodes(options?: { limit?: number; cursor?: string; order?: 'asc' | 'desc'; sessionId?: string; agentId?: string; task?: string; outcome?: 'done' | 'max_steps' | 'error'; from?: string; to?: string }): Promise<MemoryEpisodePage>
  getMemoryCompaction(): Promise<MemoryCompactionSnapshot>
  getTasks(options?: { limit?: number; cursor?: string }): Promise<TaskPage>
  getEvaluationReadiness(): Promise<EvaluationReadiness>
  getWorkspaces(): Promise<WorkspaceSession[]>
  getWorkspace(workspaceId: string): Promise<WorkspaceSession>
  getWorkspaceSnapshots(workspaceId: string): Promise<WorkspaceSnapshotSummary[]>
  getCurrentProject(): Promise<CurrentProject>
  listProjectFiles(path?: string): Promise<ProjectContent>
  searchProject(query: string, path?: string, k?: number): Promise<ProjectSearchResult>
  getSessions(options?: { limit?: number; cursor?: string }): Promise<SessionPage>
  getSession(sessionId: string): Promise<IndexedSession>
  getSessionEvents(sessionId: string, options?: { limit?: number; afterSeq?: number }): Promise<SessionEventPage>
  resumeSession(sessionId: string): Promise<SessionForkResult>
  forkSession(sessionId: string, atSeq: number): Promise<SessionForkResult>
  getTask(id: string): Promise<TaskRecord>
  getTaskEvents(id: string, options?: { limit?: number; afterSeq?: number }): Promise<TaskTimelinePage>
  getTaskDiff(id: string, seq: number, offsetBytes?: number): Promise<TaskDiffPage>
  createTask(body: { prompt: string; idempotencyKey: string; provider?: string; model?: string; sessionId?: string }): Promise<{ task: TaskRecord; created: boolean }>
  cancelTask(body: { id: string; expectedVersion: number }): Promise<TaskRecord>
  revertTask(body: { id: string }): Promise<{ restored: string[]; skipped: string[] }>
  getSkills(): Promise<{ name: string; description: string }[]>
  saveSkill(markdown: string): Promise<void>
  deleteSkill(name: string): Promise<void>
  getUiSettings(): Promise<{ key: string; label: string; min: number; max: number; value: number }[]>
  saveUiSettings(values: Record<string, number>): Promise<void>
  uploadFile(body: { name: string; data: string }): Promise<{ path: string }>
  getLocalModel(): Promise<{ configured: { kind: string; model: string } | null }>
  detectLocalModels(body: { kind: 'ollama' | 'lmstudio'; baseUrl?: string }): Promise<{ models: string[] }>
  useLocalModel(body: { kind: 'ollama' | 'lmstudio'; baseUrl?: string; model: string; textToolCalls?: boolean }): Promise<void>
  removeLocalModel(): Promise<void>
  getApprovals(options?: { limit?: number; cursor?: string }): Promise<ApprovalPage>
  getApprovalContent(id: string, offsetBytes?: number): Promise<ApprovalContentPage>
  getApprovalHistory(options?: { limit?: number; cursor?: string; status?: 'approved' | 'denied' | 'expired' }): Promise<ApprovalHistoryPage>
  resolveApproval(body: { id: string; expectedVersion: number; approve: boolean; note?: string }): Promise<void>
  getProviderSetup(): Promise<ProviderSetupStatus>
  getModelPool(): Promise<unknown>
  getExternalMemory(): Promise<unknown>
  testProvider(body: { provider: 'openai' | 'openrouter'; model: string; apiKey: string; acknowledgeRemote: true }): Promise<ProviderTestResponse>
  saveProvider(body: { testId: string; bindingConsent: true; projectConsent: true }): Promise<ProviderSaveResponse>
  grantProjectConsent(): Promise<unknown>
  revokeProjectConsent(): Promise<unknown>
  revokeBindingConsent(): Promise<unknown>
  deleteProvider(): Promise<unknown>
  postJson(path: string, body: unknown, timeoutOverrideMs?: number): Promise<unknown>
}

function parseEvaluationReadiness(value: unknown): EvaluationReadiness {
  if (!isRecord(value) || !isRecord(value.data)) {
    throw new ApiClientError('invalid-response', 'The evaluation readiness endpoint returned an invalid response.')
  }
  const data = value.data
  if (!['blocked-human', 'awaiting-owner-provenance-commit'].includes(String(data.status)) ||
      !['totalLabels', 'goodLabels', 'badLabels', 'genuineSessions', 'minimumLabels'].every((key) => typeof data[key] === 'number' && Number.isSafeInteger(data[key])) ||
      typeof data.hasBothClasses !== 'boolean' || typeof data.allSessionsPresent !== 'boolean' ||
      typeof data.labelsSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.labelsSha256) ||
      data.scoringEnabled !== false || typeof data.reason !== 'string' || typeof data.labelsReturned !== 'number' || !Number.isSafeInteger(data.labelsReturned) || data.labelsReturned < 0 || data.labelsReturned > 100 || typeof data.labelsTruncated !== 'boolean' || !Array.isArray(data.labels) || data.labels.length > 100 || data.labelsReturned !== data.labels.length || data.labelsTruncated !== ((data.totalLabels as number) > data.labelsReturned)) {
    throw new ApiClientError('invalid-response', 'The evaluation readiness endpoint returned an invalid response.')
  }
  const labels = data.labels.map((item) => {
    if (!isRecord(item) || typeof item.sessionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(item.sessionId) ||
        (item.label !== 'good' && item.label !== 'bad') || typeof item.genuineSessionPresent !== 'boolean' ||
        typeof item.eventCount !== 'number' || !Number.isSafeInteger(item.eventCount) || item.eventCount < 0 ||
        typeof item.indexed !== 'boolean') throw new ApiClientError('invalid-response', 'An evaluation label record is invalid.')
    return item as unknown as EvaluationLabel
  })
  return { ...data, labels } as unknown as EvaluationReadiness
}

function parseWorkspaceSession(value: unknown): WorkspaceSession {
  const states = ['creating', 'ready', 'transferring', 'running', 'closing', 'closed', 'failed', 'unknown']
  if (!isRecord(value) || typeof value.workspaceId !== 'string' || typeof value.projectId !== 'string' ||
      typeof value.taskId !== 'string' || typeof value.sessionId !== 'string' || typeof value.provider !== 'string' ||
      typeof value.ownerId !== 'string' || !states.includes(String(value.state)) ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
      typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt)) ||
      (value.leaseId !== undefined && typeof value.leaseId !== 'string') ||
      (value.fencingToken !== undefined && (typeof value.fencingToken !== 'number' || !Number.isSafeInteger(value.fencingToken)))) {
    throw new ApiClientError('invalid-response', 'The workspace endpoint returned an invalid session.')
  }
  return value as unknown as WorkspaceSession
}
function parseWorkspaceList(value: unknown): WorkspaceSession[] {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 1) {
    throw new ApiClientError('invalid-response', 'The workspace endpoint returned an invalid page.')
  }
  return value.data.items.map(parseWorkspaceSession)
}
function parseWorkspaceSnapshots(value: unknown): WorkspaceSnapshotSummary[] {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 50) {
    throw new ApiClientError('invalid-response', 'The workspace snapshot endpoint returned an invalid page.')
  }
  return value.data.items.map((item) => {
    if (!isRecord(item) || typeof item.snapshotId !== 'string' || typeof item.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(item.createdAt)) || typeof item.totalBytes !== 'number' || !Number.isSafeInteger(item.totalBytes) ||
        typeof item.manifestSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(item.manifestSha256) ||
        typeof item.entryCount !== 'number' || !Number.isSafeInteger(item.entryCount) ||
        typeof item.fileCount !== 'number' || !Number.isSafeInteger(item.fileCount)) {
      throw new ApiClientError('invalid-response', 'The workspace snapshot endpoint returned an invalid record.')
    }
    return item as unknown as WorkspaceSnapshotSummary
  })
}

function parseCurrentProject(value: unknown): CurrentProject {
  if (!isRecord(value) || !isRecord(value.data) || typeof value.data.projectId !== 'string' ||
      typeof value.data.name !== 'string' || typeof value.data.profile !== 'string' || typeof value.data.retrieval !== 'boolean') {
    throw new ApiClientError('invalid-response', 'The current project endpoint returned an invalid response.')
  }
  return { projectId: value.data.projectId, name: value.data.name, profile: value.data.profile, retrieval: value.data.retrieval }
}
function parseProjectContent(value: unknown): ProjectContent {
  if (!isRecord(value) || !isRecord(value.data) || typeof value.data.path !== 'string' ||
      typeof value.data.content !== 'string' || value.data.content.length > 4_096 || typeof value.data.truncated !== 'boolean' || value.data.bounded !== true) {
    throw new ApiClientError('invalid-response', 'The project retrieval endpoint returned an invalid response.')
  }
  return { path: value.data.path, content: value.data.content, truncated: value.data.truncated, bounded: true }
}
function parseProjectSearch(value: unknown): ProjectSearchResult {
  const content = parseProjectContent(value)
  if (!isRecord(value) || !isRecord(value.data) || typeof value.data.query !== 'string' ||
      typeof value.data.k !== 'number' || !Number.isSafeInteger(value.data.k) || value.data.k < 1 || value.data.k > 20) {
    throw new ApiClientError('invalid-response', 'The project search endpoint returned an invalid response.')
  }
  return { ...content, query: value.data.query, k: value.data.k }
}

function parseIndexedSession(value: unknown): IndexedSession {
  if (!isRecord(value) || typeof value.sessionId !== 'string' || !/^[A-Za-z0-9._-]{1,128}$/.test(value.sessionId) ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
      typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) ||
      typeof value.lastSeq !== 'number' || !Number.isSafeInteger(value.lastSeq) || value.lastSeq < 1 ||
      typeof value.eventCount !== 'number' || !Number.isSafeInteger(value.eventCount) || value.eventCount < 1 ||
      typeof value.lastEventType !== 'string' ||
      (value.sourceComplete !== undefined && typeof value.sourceComplete !== 'boolean') || value.lastEventType.length > 128) {
    throw new ApiClientError('invalid-response', 'The session endpoint returned an invalid session record.')
  }
  return value as unknown as IndexedSession
}
function parseSessionPage(value: unknown): SessionPage {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 50 ||
      (value.data.nextCursor !== undefined && (typeof value.data.nextCursor !== 'string' || value.data.nextCursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.data.nextCursor)))) {
    throw new ApiClientError('invalid-response', 'The sessions endpoint returned an invalid page.')
  }
  return { items: value.data.items.map(parseIndexedSession), ...(typeof value.data.nextCursor === 'string' ? { nextCursor: value.data.nextCursor } : {}) }
}
function parseSessionEventPage(value: unknown): SessionEventPage {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 50 ||
      (value.data.nextAfterSeq !== undefined && (typeof value.data.nextAfterSeq !== 'number' || !Number.isSafeInteger(value.data.nextAfterSeq) || value.data.nextAfterSeq < 0))) {
    throw new ApiClientError('invalid-response', 'The session event endpoint returned an invalid page.')
  }
  const items = value.data.items.map((item) => {
    if (!isRecord(item) || typeof item.seq !== 'number' || !Number.isSafeInteger(item.seq) || item.seq < 1 ||
        typeof item.ts !== 'string' || !Number.isFinite(Date.parse(item.ts)) || typeof item.type !== 'string' ||
        !isRecord(item.summary) || (item.actor !== undefined && typeof item.actor !== 'string')) {
      throw new ApiClientError('invalid-response', 'The session event endpoint returned an invalid event.')
    }
    const summary: Record<string, string | number | boolean | null> = Object.create(null)
    for (const [key, field] of Object.entries(item.summary)) {
      if (key.length > 64 || !(field === null || typeof field === 'string' || typeof field === 'number' && Number.isFinite(field) || typeof field === 'boolean')) {
        throw new ApiClientError('invalid-response', 'The session event summary is invalid.')
      }
      summary[key] = field
    }
    return { seq: item.seq, ts: item.ts, type: item.type, ...(typeof item.actor === 'string' ? { actor: item.actor } : {}), summary }
  })
  if (value.data.truncatedBeforeSeq !== undefined && (typeof value.data.truncatedBeforeSeq !== 'number' || !Number.isSafeInteger(value.data.truncatedBeforeSeq) || value.data.truncatedBeforeSeq < 1)) throw new ApiClientError('invalid-response', 'The session event retention cursor is invalid.')
  return { items, ...(typeof value.data.nextAfterSeq === 'number' ? { nextAfterSeq: value.data.nextAfterSeq } : {}), ...(typeof value.data.truncatedBeforeSeq === 'number' ? { truncatedBeforeSeq: value.data.truncatedBeforeSeq } : {}) }
}
function parseSessionForkResult(value: unknown): SessionForkResult {
  if (!isRecord(value) || !isRecord(value.data) || typeof value.data.sessionId !== 'string' ||
      typeof value.data.forkedFrom !== 'string' || typeof value.data.atSeq !== 'number' || !Number.isSafeInteger(value.data.atSeq) || value.data.atSeq < 1) {
    throw new ApiClientError('invalid-response', 'The session fork endpoint returned an invalid response.')
  }
  return { sessionId: value.data.sessionId, forkedFrom: value.data.forkedFrom, atSeq: value.data.atSeq, session: parseIndexedSession(value.data.session) }
}

function parseTask(value: unknown): TaskRecord {
  if (!isRecord(value) || typeof value.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.id) ||
      typeof value.projectId !== 'string' || typeof value.sessionId !== 'string' ||
      !['queued', 'running', 'waiting_approval', 'cancel_requested', 'completed', 'failed', 'cancelled', 'interrupted'].includes(String(value.status)) ||
      typeof value.prompt !== 'string' || value.prompt.length > 16_000 ||
      typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)) ||
      typeof value.updatedAt !== 'string' || !Number.isFinite(Date.parse(value.updatedAt)) ||
      typeof value.version !== 'number' || !Number.isSafeInteger(value.version) || value.version < 1 ||
      (value.provider !== undefined && typeof value.provider !== 'string') ||
      (value.model !== undefined && typeof value.model !== 'string') ||
      (value.result !== undefined && (typeof value.result !== 'string' || value.result.length > 16_000)) ||
      (value.error !== undefined && (typeof value.error !== 'string' || value.error.length > 4_096)) ||
      (value.promptTruncated !== undefined && typeof value.promptTruncated !== 'boolean') ||
      (value.resultTruncated !== undefined && typeof value.resultTruncated !== 'boolean') ||
      (value.errorTruncated !== undefined && typeof value.errorTruncated !== 'boolean')) {
    throw new ApiClientError('invalid-response', 'The task endpoint returned an invalid task record.')
  }
  return value as unknown as TaskRecord
}

function parseTaskPage(value: unknown): TaskPage {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 50 ||
      (value.data.nextCursor !== undefined && (typeof value.data.nextCursor !== 'string' || value.data.nextCursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.data.nextCursor)))) {
    throw new ApiClientError('invalid-response', 'The tasks endpoint returned an invalid page.')
  }
  return { items: value.data.items.map(parseTask), ...(typeof value.data.nextCursor === 'string' ? { nextCursor: value.data.nextCursor } : {}) }
}

function parseTaskDiffPage(value: unknown, taskId: string, seq: number, expectedOffset: number): TaskDiffPage {
  if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The task diff endpoint returned an invalid response.')
  const data = value.data
  if (data.taskId !== taskId || data.seq !== seq || data.offsetBytes !== expectedOffset ||
      !Number.isSafeInteger(data.totalBytes) || (data.totalBytes as number) < 0 || (data.totalBytes as number) > 2 * 1024 * 1024 ||
      !Array.isArray(data.chunks) || data.chunks.length > 32 ||
      data.chunks.some((chunk) => typeof chunk !== 'string' || chunk.length > 3_000) ||
      typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256)) {
    throw new ApiClientError('invalid-response', 'The task diff endpoint returned an invalid page.')
  }
  const content = (data.chunks as string[]).join('')
  const pageBytes = new TextEncoder().encode(content).byteLength
  if (pageBytes > 64 * 1024 ||
      (data.nextOffsetBytes !== undefined &&
        (!Number.isSafeInteger(data.nextOffsetBytes) || (data.nextOffsetBytes as number) !== expectedOffset + pageBytes || (data.nextOffsetBytes as number) >= (data.totalBytes as number))) ||
      (data.nextOffsetBytes === undefined && expectedOffset + pageBytes !== (data.totalBytes as number))) {
    throw new ApiClientError('invalid-response', 'The task diff page is incomplete or exceeds its byte limit.')
  }
  return {
    taskId, seq, offsetBytes: expectedOffset, totalBytes: data.totalBytes as number,
    sha256: data.sha256, content,
    ...(typeof data.nextOffsetBytes === 'number' ? { nextOffsetBytes: data.nextOffsetBytes } : {}),
  }
}

function parseTaskTimelinePage(value: unknown): TaskTimelinePage {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 50 ||
      (value.data.nextAfterSeq !== undefined && (typeof value.data.nextAfterSeq !== 'number' || !Number.isSafeInteger(value.data.nextAfterSeq) || value.data.nextAfterSeq < 0))) {
    throw new ApiClientError('invalid-response', 'The task timeline endpoint returned an invalid page.')
  }
  const items = value.data.items.map((item) => {
    if (!isRecord(item) || typeof item.seq !== 'number' || !Number.isSafeInteger(item.seq) || item.seq < 1 ||
        typeof item.ts !== 'string' || !Number.isFinite(Date.parse(item.ts)) || typeof item.type !== 'string' || item.type.length > 128 ||
        !isRecord(item.summary) || (item.actor !== undefined && typeof item.actor !== 'string')) {
      throw new ApiClientError('invalid-response', 'The task timeline endpoint returned an invalid event.')
    }
    const summary: Record<string, string | number | boolean | null> = Object.create(null)
    for (const [key, field] of Object.entries(item.summary)) {
      if (key.length > 64 || !(field === null || typeof field === 'string' || typeof field === 'number' && Number.isFinite(field) || typeof field === 'boolean')) {
        throw new ApiClientError('invalid-response', 'The task timeline endpoint returned an invalid summary.')
      }
      summary[key] = field
    }
    return { seq: item.seq, ts: item.ts, type: item.type, ...(typeof item.actor === 'string' ? { actor: item.actor } : {}), summary }
  })
  return { items, ...(typeof value.data.nextAfterSeq === 'number' ? { nextAfterSeq: value.data.nextAfterSeq } : {}) }
}

function parseApprovalPage(value: unknown): ApprovalPage {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 1 ||
      typeof value.data.pendingCount !== 'number' || !Number.isSafeInteger(value.data.pendingCount) || value.data.pendingCount < 0 ||
      (value.data.nextCursor !== undefined && (typeof value.data.nextCursor !== 'string' || value.data.nextCursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.data.nextCursor)))) {
    throw new ApiClientError('invalid-response', 'The approvals endpoint returned an invalid page.')
  }
  const items = value.data.items.map((item) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !/^ap-[0-9a-f-]{36}$/i.test(item.id) ||
        typeof item.sessionId !== 'string' || typeof item.tool !== 'string' || typeof item.actionClass !== 'string' ||
        typeof item.reason !== 'string' || item.reason.length > 2_000 || typeof item.inputBytes !== 'number' || !Number.isSafeInteger(item.inputBytes) || item.inputBytes < 0 || item.inputBytes > 2 * 1024 * 1024 || typeof item.requestedAt !== 'string' || !Number.isFinite(Date.parse(item.requestedAt)) ||
        item.status !== 'pending' || typeof item.expiresAt !== 'string' || !Number.isFinite(Date.parse(item.expiresAt)) ||
        typeof item.version !== 'number' || !Number.isSafeInteger(item.version) || item.version < 1 ||
        (item.actor !== undefined && typeof item.actor !== 'string') ||
        (item.score !== undefined && (typeof item.score !== 'number' || !Number.isFinite(item.score) || item.score < 0 || item.score > 1))) {
      throw new ApiClientError('invalid-response', 'The approvals endpoint returned an invalid approval.')
    }
    return item as unknown as ApprovalItem
  })
  return { items, pendingCount: value.data.pendingCount as number, ...(typeof value.data.nextCursor === 'string' ? { nextCursor: value.data.nextCursor } : {}) }
}

function parseApprovalContentPage(value: unknown, expectedId: string, expectedOffset: number): ApprovalContentPage {
  if (!isRecord(value) || !isRecord(value.data) || value.data.id !== expectedId ||
      value.data.offsetBytes !== expectedOffset || typeof value.data.totalBytes !== 'number' ||
      !Number.isSafeInteger(value.data.totalBytes) || value.data.totalBytes < 0 || value.data.totalBytes > 2 * 1024 * 1024 ||
      typeof value.data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(value.data.sha256) ||
      !Array.isArray(value.data.chunks) || value.data.chunks.length > 32 ||
      value.data.chunks.some((chunk) => typeof chunk !== 'string' || chunk.length > 3_000)) {
    throw new ApiClientError('invalid-response', 'The approval content endpoint returned an invalid page.')
  }
  const chunks = value.data.chunks as string[]
  const pageBytes = new TextEncoder().encode(chunks.join('')).byteLength
  if (pageBytes > 64 * 1024) throw new ApiClientError('invalid-response', 'The approval content page exceeds its byte limit.')
  const nextOffsetBytes = value.data.nextOffsetBytes
  if (nextOffsetBytes !== undefined) {
    if (typeof nextOffsetBytes !== 'number' || !Number.isSafeInteger(nextOffsetBytes) ||
        nextOffsetBytes !== expectedOffset + pageBytes || nextOffsetBytes >= value.data.totalBytes) {
      throw new ApiClientError('invalid-response', 'The approval content cursor is invalid.')
    }
  } else if (expectedOffset + pageBytes !== value.data.totalBytes) {
    throw new ApiClientError('invalid-response', 'The approval content page ended before the snapshot was complete.')
  }
  return {
    id: expectedId, offsetBytes: expectedOffset, totalBytes: value.data.totalBytes,
    sha256: value.data.sha256, chunks,
    ...(typeof nextOffsetBytes === 'number' ? { nextOffsetBytes } : {}),
  }
}

function parseApprovalHistoryPage(value: unknown): ApprovalHistoryPage {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 50 ||
      (value.data.nextCursor !== undefined && (typeof value.data.nextCursor !== 'string' || value.data.nextCursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.data.nextCursor)))) {
    throw new ApiClientError('invalid-response', 'The approval history endpoint returned an invalid page.')
  }
  const items = value.data.items.map((item) => {
    if (!isRecord(item) || typeof item.id !== 'string' || !/^ap-[0-9a-f-]{36}$/i.test(item.id) ||
        typeof item.sessionId !== 'string' || typeof item.tool !== 'string' || typeof item.actionClass !== 'string' ||
        typeof item.reason !== 'string' || typeof item.requestedAt !== 'string' || !Number.isFinite(Date.parse(item.requestedAt)) ||
        !['approved', 'denied', 'expired'].includes(String(item.status)) ||
        typeof item.expiresAt !== 'string' || !Number.isFinite(Date.parse(item.expiresAt)) ||
        typeof item.version !== 'number' || !Number.isSafeInteger(item.version) || item.version < 1) {
      throw new ApiClientError('invalid-response', 'The approval history endpoint returned an invalid record.')
    }
    let decision: ApprovalHistoryItem['decision']
    if (item.decision !== undefined) {
      if (!isRecord(item.decision) || typeof item.decision.approve !== 'boolean' || typeof item.decision.by !== 'string' ||
          typeof item.decision.decidedAt !== 'string' || !Number.isFinite(Date.parse(item.decision.decidedAt)) ||
          (item.decision.note !== undefined && typeof item.decision.note !== 'string')) {
        throw new ApiClientError('invalid-response', 'The approval history decision is invalid.')
      }
      decision = item.decision as ApprovalHistoryItem['decision']
    }
    return { id: item.id, sessionId: item.sessionId, tool: item.tool, actionClass: item.actionClass, reason: item.reason,
      requestedAt: item.requestedAt, status: item.status as ApprovalHistoryItem['status'], expiresAt: item.expiresAt,
      version: item.version, ...(decision ? { decision } : {}) }
  })
  return { items, ...(typeof value.data.nextCursor === 'string' ? { nextCursor: value.data.nextCursor } : {}) }
}

type Fetcher = typeof fetch

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function parseHealth(value: unknown): HealthResponse {
  if (!isRecord(value) || value.status !== 'ok' || value.apiVersion !== 1) {
    throw new ApiClientError('invalid-response', 'The health endpoint returned an unexpected response.')
  }
  return { status: 'ok', apiVersion: 1 }
}

function parseCapabilities(value: unknown): CapabilitySnapshot {
  if (!isRecord(value) || !isRecord(value.capabilities)) {
    throw new ApiClientError('invalid-response', 'The capabilities endpoint returned an unexpected response.')
  }
  const raw = value.capabilities
  if (typeof raw.profile !== 'string' || typeof raw.projectId !== 'string' ||
      !isRecord(raw.services) || !isRecord(raw.routes)) {
    throw new ApiClientError('invalid-response', 'The capabilities endpoint returned an unexpected response.')
  }
  const services: Record<string, boolean> = Object.create(null)
  const routes: Record<string, boolean> = Object.create(null)
  for (const [key, enabled] of Object.entries(raw.services)) {
    if (typeof enabled !== 'boolean') throw new ApiClientError('invalid-response', 'The capabilities endpoint returned invalid service flags.')
    services[key] = enabled
  }
  for (const [key, enabled] of Object.entries(raw.routes)) {
    if (typeof enabled !== 'boolean') throw new ApiClientError('invalid-response', 'The capabilities endpoint returned invalid route flags.')
    routes[key] = enabled
  }
  return { profile: raw.profile, projectId: raw.projectId, services, routes }
}

function parseProviders(value: unknown): ProviderSnapshot {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.providers) || value.data.providers.length > 32 || value.data.providers.some((item) => typeof item !== 'string')) {
    throw new ApiClientError('invalid-response', 'The provider endpoint returned an unexpected response.')
  }
  return { providers: [...value.data.providers] as string[] }
}

function parseTools(value: unknown): ToolSnapshot {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.tools) || value.data.tools.length > 100) {
    throw new ApiClientError('invalid-response', 'The tool endpoint returned an unexpected response.')
  }
  const tools = value.data.tools.map((tool) => {
    if (!isRecord(tool) || typeof tool.name !== 'string' || typeof tool.description !== 'string' || typeof tool.actionClass !== 'string' || tool.name.length > 128 || tool.description.length > 512 || tool.actionClass.length > 32) {
      throw new ApiClientError('invalid-response', 'The tool endpoint returned an invalid tool entry.')
    }
    return { name: tool.name, description: tool.description, actionClass: tool.actionClass }
  })
  return { tools }
}

function parseToolActivity(value: unknown): ToolActivitySnapshot {
  if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.entries) || value.data.entries.length > 100) {
    throw new ApiClientError('invalid-response', 'The tool activity endpoint returned an unexpected response.')
  }
  const classes = ['read-only', 'sandbox-write', 'real-fs-write', 'external-side-effect']
  const errors = ['unknown_tool', 'invalid_input', 'denied', 'execution', 'output']
  const entries = value.data.entries.map((entry): ToolActivityEntry => {
    if (!isRecord(entry) || typeof entry.timestamp !== 'string' || entry.timestamp.length > 40 || !Number.isFinite(Date.parse(entry.timestamp)) || typeof entry.tool !== 'string' || entry.tool.length < 1 || entry.tool.length > 64 || (entry.actionClass !== undefined && (typeof entry.actionClass !== 'string' || !classes.includes(entry.actionClass))) || (entry.outcome !== 'success' && entry.outcome !== 'failure') || (entry.errorKind !== undefined && (typeof entry.errorKind !== 'string' || !errors.includes(entry.errorKind)))) {
      throw new ApiClientError('invalid-response', 'The tool activity endpoint returned an invalid activity entry.')
    }
    return { timestamp: entry.timestamp, tool: entry.tool, ...(typeof entry.actionClass === 'string' ? { actionClass: entry.actionClass as ToolActivityEntry['actionClass'] } : {}), outcome: entry.outcome, ...(typeof entry.errorKind === 'string' ? { errorKind: entry.errorKind as ToolActivityEntry['errorKind'] } : {}) }
  })
  return { entries }
}

function parseEgress(value: unknown): EgressSnapshot {
  if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The egress endpoint returned an unexpected response.')
  const data = value.data
  if (typeof data.projectId !== 'string' || typeof data.consented !== 'boolean' || !Array.isArray(data.allowedHosts) || data.allowedHosts.length > 100 || data.allowedHosts.some((host) => typeof host !== 'string') || (data.decidedAt !== undefined && typeof data.decidedAt !== 'string')) {
    throw new ApiClientError('invalid-response', 'The egress endpoint returned an invalid status.')
  }
  return { projectId: data.projectId, consented: data.consented, ...(typeof data.decidedAt === 'string' ? { decidedAt: data.decidedAt } : {}), allowedHosts: [...data.allowedHosts] as string[] }
}

function parseBudgets(value: unknown): BudgetSnapshot {
  if (!isRecord(value) || !isRecord(value.data) || typeof value.data.configured !== 'boolean') {
    throw new ApiClientError('invalid-response', 'The budget endpoint returned an unexpected response.')
  }
  if (!value.data.configured) return { configured: false }
  const status = value.data.status
  if (!isRecord(status)) throw new ApiClientError('invalid-response', 'The budget endpoint returned an invalid status.')
  const metrics = ['requests', 'tokens'] as const
  const scopes = ['task', 'session', 'day'] as const
  const parsed = {} as NonNullable<BudgetSnapshot['status']>
  for (const metric of metrics) {
    const rows = status[metric]
    if (!isRecord(rows)) throw new ApiClientError('invalid-response', 'The budget endpoint returned an invalid metric.')
    const byScope = {} as Record<typeof scopes[number], BudgetScopeSnapshot>
    for (const scope of scopes) {
      const row = rows[scope]
      if (!isRecord(row) || typeof row.used !== 'number' || !Number.isFinite(row.used) || typeof row.softBreached !== 'boolean' || typeof row.hardBreached !== 'boolean' || (row.soft !== undefined && (typeof row.soft !== 'number' || !Number.isFinite(row.soft))) || (row.hard !== undefined && (typeof row.hard !== 'number' || !Number.isFinite(row.hard)))) {
        throw new ApiClientError('invalid-response', 'The budget endpoint returned an invalid scope status.')
      }
      byScope[scope] = { used: row.used, ...(typeof row.soft === 'number' ? { soft: row.soft } : {}), ...(typeof row.hard === 'number' ? { hard: row.hard } : {}), softBreached: row.softBreached, hardBreached: row.hardBreached }
    }
    parsed[metric] = byScope
  }
  return { configured: true, status: parsed }
}

const SESSION_TOKEN_STORAGE_KEY = 'harness.local-api.session-token'

/** The local API deliberately binds to loopback; hosted origins cannot bootstrap it. */
export function isLocalHarnessOrigin(hostname: string): boolean {
  return hostname === '127.0.0.1' || hostname === 'localhost'
}

function readStoredSessionToken(): string | undefined {
  try { return typeof localStorage === 'undefined' ? undefined : localStorage.getItem(SESSION_TOKEN_STORAGE_KEY) ?? undefined } catch { return undefined }
}
function writeStoredSessionToken(token: string | undefined): void {
  try {
    if (typeof localStorage === 'undefined') return
    if (token) localStorage.setItem(SESSION_TOKEN_STORAGE_KEY, token)
    else localStorage.removeItem(SESSION_TOKEN_STORAGE_KEY)
  } catch { /* Storage may be unavailable; the in-memory token still works for this page. */ }
}

/** Read the one-time startup secret from a `#key=` link and remove it from the address bar. */
export function takeSecretFromLink(
  location: Pick<Location, 'hash' | 'pathname' | 'search'>,
  history: Pick<History, 'replaceState'>,
): string | null {
  const match = /^#key=([A-Za-z0-9_-]{43})$/.exec(location.hash)
  if (!match) return null
  history.replaceState(null, '', location.pathname + location.search)
  return match[1] ?? null
}

/** Create an API client with a same-origin session token shared across browser tabs and one-time startup-secret bootstrap. */
export function createApiClient(
  fetcher: Fetcher = fetch,
  timeoutMs = 5_000,
  bootstrapSecretProvider: () => string | null = () => {
    if (typeof window === 'undefined' || !isLocalHarnessOrigin(window.location.hostname)) return null
    return takeSecretFromLink(window.location, window.history)
      ?? window.prompt('Open the sign-in link printed in the terminal, or paste its key here.')
  },
): ApiClient {
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 60_000) {
    throw new RangeError('API timeout must be an integer from 1 to 60000 ms')
  }
  const hasSignInLink = typeof window !== 'undefined' && window.location.hash.startsWith('#key=')
  if (hasSignInLink) writeStoredSessionToken(undefined)
  let sessionToken: string | undefined = readStoredSessionToken()
  let sessionBootstrapPromise: Promise<void> | undefined

  async function performRequest(path: string, init: RequestInit, timeoutOverrideMs: number): Promise<unknown> {
    const controller = new AbortController()
    const timeout = globalThis.setTimeout(() => controller.abort(), timeoutOverrideMs)
    try {
      const response = await fetcher(path, {
        ...init,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: { Accept: 'application/json', ...(path !== '/api/v1/session' && sessionToken ? { 'X-Harness-Session': sessionToken } : {}), ...init.headers },
        signal: controller.signal,
      })
      let value: unknown
      try {
        const contentType = response.headers.get('content-type') ?? ''
        if (!contentType.toLowerCase().includes('application/json')) {
          throw new ApiClientError('invalid-response', 'The local API returned a non-JSON response.', response.status)
        }
        value = await response.json() as unknown
      } catch (error) {
        if (error instanceof ApiClientError) throw error
        throw new ApiClientError('invalid-response', 'The local API returned malformed JSON.', response.status)
      }
      if (!response.ok) {
        const envelope = isRecord(value) && isRecord(value.error) ? value.error : undefined
        const message = typeof envelope?.message === 'string' ? envelope.message : 'The local API request failed.'
        const code = typeof envelope?.code === 'string' ? envelope.code : undefined
        throw new ApiClientError('http', message, response.status, code)
      }
      return value
    } catch (error) {
      if (error instanceof ApiClientError) throw error
      if (controller.signal.aborted) throw new ApiClientError('timeout', `The local API request timed out after ${timeoutOverrideMs} ms.`)
      throw new ApiClientError('network', 'The local API could not be reached.')
    } finally {
      globalThis.clearTimeout(timeout)
    }
  }

  async function refreshSessionToken(timeoutOverrideMs: number): Promise<void> {
    if (sessionToken) return
    if (sessionBootstrapPromise) return sessionBootstrapPromise
    const pending = (async () => {
      const secret = bootstrapSecretProvider()
      if (typeof secret !== 'string' || !secret.trim()) {
        const message = typeof window !== 'undefined' && !isLocalHarnessOrigin(window.location.hostname)
          ? 'The hosted Harness UI has no remote runtime configured. Start Harness locally with npm start and open the 127.0.0.1 sign-in URL printed in the terminal.'
          : 'A one-time Harness startup secret is required to open this browser session.'
        throw new ApiClientError('http', message, 403, 'forbidden')
      }
      const session = await performRequest('/api/v1/session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ secret }),
      }, timeoutOverrideMs)
      if (!isRecord(session) || typeof session.token !== 'string' || !session.token) {
        throw new ApiClientError('invalid-response', 'The local API did not provide an API session.')
      }
      sessionToken = session.token
      writeStoredSessionToken(sessionToken)
    })()
    sessionBootstrapPromise = pending
    try { await pending } finally { if (sessionBootstrapPromise === pending) sessionBootstrapPromise = undefined }
  }

  async function request(path: string, init: RequestInit = {}, timeoutOverrideMs = timeoutMs): Promise<unknown> {
    if (path !== '/api/v1/session' && !sessionToken) await refreshSessionToken(timeoutOverrideMs)
    const tokenAtStart = sessionToken
    try {
      return await performRequest(path, init, timeoutOverrideMs)
    } catch (error) {
      const staleSession = path !== '/api/v1/session' && error instanceof ApiClientError && error.kind === 'http' && error.status === 403 && error.code === 'forbidden' && /session token/i.test(error.message)
      if (!staleSession) throw error
      if (sessionToken === tokenAtStart) { sessionToken = undefined; writeStoredSessionToken(undefined) }
      await refreshSessionToken(timeoutOverrideMs)
      return performRequest(path, init, timeoutOverrideMs)
    }
  }

  return {
    async getHealth() {
      return parseHealth(await request('/api/v1/health'))
    },
    async getCapabilities() {
      return parseCapabilities(await request('/api/v1/capabilities'))
    },
    async getProviders() {
      return parseProviders(await request('/api/v1/providers'))
    },
    async getTools() {
      return parseTools(await request('/api/v1/tools'))
    },
    async getToolActivity() {
      return parseToolActivity(await request('/api/v1/tool-activity'))
    },
    async getEgress() {
      return parseEgress(await request('/api/v1/egress'))
    },
    async getBudgets() {
      return parseBudgets(await request('/api/v1/budgets'))
    },
    async getDoctor() {
      const value = await request('/api/v1/doctor')
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The doctor endpoint returned an unexpected response.')
      const data = value.data
      if (!isRecord(data.budgets) || typeof data.budgets.configured !== 'boolean' || !isRecord(data.credentials) || !['keychain', 'file', 'unresolved'].includes(String(data.credentials.active)) || !isRecord(data.egress) || !Array.isArray(data.providers) || data.providers.length > 32 || data.providers.some((name) => typeof name !== 'string' || name.length > 128)) throw new ApiClientError('invalid-response', 'The doctor endpoint returned invalid status fields.')
      const egress = parseEgress({ data: data.egress })
      let budgets: DoctorSnapshot['budgets'] = { configured: data.budgets.configured }
      if (data.budgets.configured) {
        const parsed = parseBudgets({ data: { configured: true, status: data.budgets.status } })
        if (!parsed.status) throw new ApiClientError('invalid-response', 'The doctor endpoint returned invalid budget details.')
        budgets = { configured: true, status: parsed.status }
      }
      let rateLimit: RateLimitSnapshot | null = null
      if (data.rateLimit !== null) {
        const rate = data.rateLimit
        if (!isRecord(rate) || typeof rate.perMinute !== 'number' || !Number.isSafeInteger(rate.perMinute) || (rate.requestsInWindow !== undefined && (typeof rate.requestsInWindow !== 'number' || !Number.isSafeInteger(rate.requestsInWindow))) || (rate.remainingInWindow !== undefined && (typeof rate.remainingInWindow !== 'number' || !Number.isSafeInteger(rate.remainingInWindow))) || typeof rate.maxConcurrent !== 'number' || !Number.isSafeInteger(rate.maxConcurrent) || typeof rate.maxPending !== 'number' || !Number.isSafeInteger(rate.maxPending) || typeof rate.inFlight !== 'number' || !Number.isSafeInteger(rate.inFlight) || typeof rate.pending !== 'number' || !Number.isSafeInteger(rate.pending) || typeof rate.shared !== 'boolean' || (rate.perDay !== undefined && (typeof rate.perDay !== 'number' || !Number.isSafeInteger(rate.perDay))) || (rate.remainingToday !== undefined && (typeof rate.remainingToday !== 'number' || !Number.isSafeInteger(rate.remainingToday)))) throw new ApiClientError('invalid-response', 'The doctor endpoint returned invalid rate-limit details.')
        rateLimit = rate as unknown as RateLimitSnapshot
      }
      return { budgets, credentials: { active: data.credentials.active as DoctorSnapshot['credentials']['active'] }, egress, providers: [...data.providers] as string[], rateLimit }
    },
    async getMemoryEpisodes(options = {}) {
      const params = new URLSearchParams()
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.cursor !== undefined) params.set('cursor', options.cursor)
      if (options.order !== undefined) params.set('order', options.order)
      if (options.sessionId !== undefined) params.set('sessionId', options.sessionId)
      if (options.agentId !== undefined) params.set('agentId', options.agentId)
      if (options.task !== undefined) params.set('task', options.task)
      if (options.outcome !== undefined) params.set('outcome', options.outcome)
      if (options.from !== undefined) params.set('from', options.from)
      if (options.to !== undefined) params.set('to', options.to)
      const encoded = params.toString()
      const suffix = encoded ? `?${encoded}` : ''
      const value = await request(`/api/v1/memory/episodes${suffix}`)
      if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.items) || value.data.items.length > 40 || (value.data.nextCursor !== undefined && (typeof value.data.nextCursor !== 'string' || value.data.nextCursor.length > 1_024 || !/^[A-Za-z0-9_-]+$/.test(value.data.nextCursor)))) {
        throw new ApiClientError('invalid-response', 'The memory episodes endpoint returned an unexpected response.')
      }
      const items = value.data.items.map((item) => {
        if (!isRecord(item) || typeof item.id !== 'string' || typeof item.ts !== 'string' || !Number.isFinite(Date.parse(item.ts)) || typeof item.sessionId !== 'string' || typeof item.agentId !== 'string' ||
            typeof item.task !== 'string' || typeof item.approach !== 'string' || typeof item.result !== 'string' ||
            !['done', 'max_steps', 'error'].includes(String(item.outcome)) || (item.lesson !== null && typeof item.lesson !== 'string') ||
            !Number.isSafeInteger(item.fromSeq) || !Number.isSafeInteger(item.toSeq) || !Number.isSafeInteger(item.steps) || !Number.isSafeInteger(item.toolCalls)) {
          throw new ApiClientError('invalid-response', 'The memory episodes endpoint returned an invalid episode.')
        }
        if (item.id.length > 256 || item.ts.length > 40 || item.sessionId.length > 128 || item.agentId.length > 128 ||
            new TextEncoder().encode(item.task).length > 500 || new TextEncoder().encode(item.approach).length > 300 || new TextEncoder().encode(item.result).length > 1_000 || (typeof item.lesson === 'string' && new TextEncoder().encode(item.lesson).length > 500)) {
          throw new ApiClientError('invalid-response', 'The memory episodes endpoint exceeded its field limits.')
        }
        return item as unknown as MemoryEpisodeItem
      })
      return { items, ...(typeof value.data.nextCursor === 'string' ? { nextCursor: value.data.nextCursor } : {}) }
    },
    async getMemoryCompaction() {
      const value = await request('/api/v1/memory/compaction')
      if (!isRecord(value) || !isRecord(value.data)) {
        throw new ApiClientError('invalid-response', 'The memory compaction endpoint returned an unexpected response.')
      }
      const data = value.data
      if (typeof data.available !== 'boolean' || typeof data.scope !== 'string' || data.scope.length > 100) {
        throw new ApiClientError('invalid-response', 'The memory compaction endpoint returned an unexpected response.')
      }
      const lastRun = data.lastRun
      if (lastRun !== null) {
        if (!isRecord(lastRun) || typeof lastRun.ts !== 'string' || !Number.isFinite(Date.parse(lastRun.ts)) ||
            !['completed', 'failed'].includes(String(lastRun.status)) ||
            (lastRun.error !== undefined && (typeof lastRun.error !== 'string' || lastRun.error.length > 500)) ||
            ['examined', 'promoted', 'failed'].some((key) => lastRun[key] !== undefined && !Number.isSafeInteger(lastRun[key])) ||
            (lastRun.dryRun !== undefined && typeof lastRun.dryRun !== 'boolean')) {
          throw new ApiClientError('invalid-response', 'The memory compaction endpoint returned an unexpected response.')
        }
      }
      return data as unknown as MemoryCompactionSnapshot
    },
    async getEvaluationReadiness() {
      return parseEvaluationReadiness(await request('/api/v1/evaluation/readiness'))
    },
    async getWorkspaces() {
      return parseWorkspaceList(await request('/api/v1/workspaces'))
    },
    async getWorkspace(workspaceId) {
      const params = new URLSearchParams({ workspaceId })
      const value = await request(`/api/v1/workspaces/detail?${params.toString()}`)
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The workspace detail endpoint returned an invalid response.')
      return parseWorkspaceSession(value.data.session)
    },
    async getWorkspaceSnapshots(workspaceId) {
      const params = new URLSearchParams({ workspaceId, limit: '20' })
      return parseWorkspaceSnapshots(await request(`/api/v1/workspaces/snapshots?${params.toString()}`))
    },
    async getCurrentProject() {
      return parseCurrentProject(await request('/api/v1/projects/current'))
    },
    async listProjectFiles(path) {
      const params = new URLSearchParams()
      if (path !== undefined) params.set('path', path)
      const encoded = params.toString()
      return parseProjectContent(await request(`/api/v1/projects/files${encoded ? `?${encoded}` : ''}`))
    },
    async searchProject(query, path, k = 8) {
      const params = new URLSearchParams({ query, k: String(k) })
      if (path !== undefined) params.set('path', path)
      return parseProjectSearch(await request(`/api/v1/projects/search?${params.toString()}`))
    },
    async getSessions(options = {}) {
      const params = new URLSearchParams()
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.cursor !== undefined) params.set('cursor', options.cursor)
      const encoded = params.toString()
      return parseSessionPage(await request(`/api/v1/sessions${encoded ? `?${encoded}` : ''}`))
    },
    async getSession(sessionId) {
      const params = new URLSearchParams({ sessionId })
      const value = await request(`/api/v1/sessions/detail?${params.toString()}`)
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The session detail endpoint returned an invalid response.')
      return parseIndexedSession(value.data.session)
    },
    async getSessionEvents(sessionId, options = {}) {
      const params = new URLSearchParams({ sessionId })
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.afterSeq !== undefined) params.set('afterSeq', String(options.afterSeq))
      return parseSessionEventPage(await request(`/api/v1/sessions/events?${params.toString()}`))
    },
    async resumeSession(sessionId) {
      return parseSessionForkResult(await this.postJson('/api/v1/sessions/resume', { sessionId }))
    },
    async forkSession(sessionId, atSeq) {
      return parseSessionForkResult(await this.postJson('/api/v1/sessions/fork', { sessionId, atSeq }))
    },
    async getTasks(options = {}) {
      const params = new URLSearchParams()
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.cursor !== undefined) params.set('cursor', options.cursor)
      const encoded = params.toString()
      const suffix = encoded ? `?${encoded}` : ''
      return parseTaskPage(await request(`/api/v1/tasks${suffix}`))
    },
    async getTask(id) {
      const params = new URLSearchParams({ id })
      const value = await request(`/api/v1/tasks/detail?${params.toString()}`)
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The task detail endpoint returned an invalid response.')
      return parseTask(value.data.task)
    },
    async getTaskDiff(id, seq, offsetBytes = 0) {
      if (!/^[0-9a-f-]{36}$/i.test(id) || !Number.isSafeInteger(seq) || seq < 1 || !Number.isSafeInteger(offsetBytes) || offsetBytes < 0 || offsetBytes > 2 * 1024 * 1024) {
        throw new ApiClientError('invalid-response', 'The task diff request is invalid.')
      }
      const params = new URLSearchParams({ taskId: id, seq: String(seq), offsetBytes: String(offsetBytes), limitBytes: String(64 * 1024) })
      return parseTaskDiffPage(await request(`/api/v1/tasks/diff?${params.toString()}`), id, seq, offsetBytes)
    },
    async getTaskEvents(id, options = {}) {
      const params = new URLSearchParams({ taskId: id })
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.afterSeq !== undefined) params.set('afterSeq', String(options.afterSeq))
      return parseTaskTimelinePage(await request(`/api/v1/tasks/events?${params.toString()}`))
    },
    async createTask(body) {
      const value = await this.postJson('/api/v1/tasks/create', body)
      if (!isRecord(value) || !isRecord(value.data) || typeof value.data.created !== 'boolean') throw new ApiClientError('invalid-response', 'The task creation endpoint returned an invalid response.')
      return { task: parseTask(value.data.task), created: value.data.created }
    },
    async getSkills() {
      const value = await request('/api/v1/skills')
      if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.skills)) throw new ApiClientError('invalid-response', 'The skill list was not understood.')
      return value.data.skills.filter(isRecord).map((entry) => ({ name: String(entry.name), description: String(entry.description) }))
    },
    async saveSkill(markdown) { await this.postJson('/api/v1/skills/save', { markdown }) },
    async deleteSkill(name) { await this.postJson('/api/v1/skills/delete', { name }) },
    async getUiSettings() {
      const value = await request('/api/v1/ui-settings')
      if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.settings)) throw new ApiClientError('invalid-response', 'The settings were not understood.')
      return value.data.settings.filter(isRecord).map((entry) => ({ key: String(entry.key), label: String(entry.label), min: Number(entry.min), max: Number(entry.max), value: Number(entry.value) }))
    },
    async saveUiSettings(values) { await this.postJson('/api/v1/ui-settings/save', values) },
    async uploadFile(body) {
      const value = await this.postJson('/api/v1/uploads', body)
      if (!isRecord(value) || !isRecord(value.data) || typeof value.data.path !== 'string') throw new ApiClientError('invalid-response', 'The upload was not understood.')
      return { path: value.data.path }
    },
    async getLocalModel() {
      const value = await request('/api/v1/local-model')
      const configured = isRecord(value) && isRecord(value.data) && isRecord(value.data.configured) ? value.data.configured : null
      return { configured: configured ? { kind: String(configured.kind), model: String(configured.model) } : null }
    },
    async detectLocalModels(body) {
      const value = await this.postJson('/api/v1/local-model/detect', body)
      if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.models)) throw new ApiClientError('invalid-response', 'The model list was not understood.')
      return { models: value.data.models.map(String) }
    },
    async useLocalModel(body) { await this.postJson('/api/v1/local-model/use', body) },
    async removeLocalModel() { await this.postJson('/api/v1/local-model/remove', {}) },
    async revertTask(body) {
      const value = await this.postJson('/api/v1/tasks/revert', body)
      if (!isRecord(value) || !isRecord(value.data) || !Array.isArray(value.data.restored) || !Array.isArray(value.data.skipped)) throw new ApiClientError('invalid-response', 'The revert endpoint returned an invalid response.')
      return { restored: value.data.restored.map(String), skipped: value.data.skipped.map(String) }
    },
    async cancelTask(body) {
      const value = await this.postJson('/api/v1/tasks/cancel', body)
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The task cancellation endpoint returned an invalid response.')
      return parseTask(value.data.task)
    },
    async getApprovals(options = {}) {
      const params = new URLSearchParams()
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.cursor !== undefined) params.set('cursor', options.cursor)
      const encoded = params.toString()
      const suffix = encoded ? `?${encoded}` : ''
      return parseApprovalPage(await request(`/api/v1/approvals${suffix}`))
    },
    async getApprovalContent(id: string, offsetBytes = 0) {
      if (!/^ap-[0-9a-f-]{36}$/i.test(id) || !Number.isSafeInteger(offsetBytes) || offsetBytes < 0) {
        throw new TypeError('approval content request is invalid')
      }
      const params = new URLSearchParams({ id, offsetBytes: String(offsetBytes), limitBytes: String(64 * 1024) })
      return parseApprovalContentPage(await request(`/api/v1/approvals/content?${params.toString()}`), id, offsetBytes)
    },
    async getApprovalHistory(options = {}) {
      const params = new URLSearchParams()
      if (options.limit !== undefined) params.set('limit', String(options.limit))
      if (options.cursor !== undefined) params.set('cursor', options.cursor)
      if (options.status !== undefined) params.set('status', options.status)
      const encoded = params.toString()
      const suffix = encoded ? `?${encoded}` : ''
      return parseApprovalHistoryPage(await request(`/api/v1/approvals/history${suffix}`))
    },
    async resolveApproval(body) {
      await this.postJson('/api/v1/approvals/resolve', body)
    },
    async getModelPool() {
      return request('/api/v1/model-pool')
    },
    async getExternalMemory() {
      return request('/api/v1/external-memory')
    },
    async getProviderSetup() {
      const value = await request('/api/v1/provider-setup')
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The provider setup endpoint returned an unexpected response.')
      const data = value.data
      if (typeof data.stored !== 'boolean' || typeof data.saved !== 'boolean' || typeof data.active !== 'boolean' || typeof data.registered !== 'boolean' || typeof data.bindingConsent !== 'boolean' || typeof data.projectConsent !== 'boolean' || typeof data.restartRequired !== 'boolean' || !Array.isArray(data.allowedHosts) || data.allowedHosts.length > 32 || data.allowedHosts.some((host) => typeof host !== 'string') || !Array.isArray(data.activeRemoteProviders) || data.activeRemoteProviders.length > 2 || data.activeRemoteProviders.some((provider) => provider !== 'openai' && provider !== 'openrouter')) {
        throw new ApiClientError('invalid-response', 'The provider setup endpoint returned invalid status fields.')
      }
      if (data.provider !== undefined && data.provider !== 'openai' && data.provider !== 'openrouter') throw new ApiClientError('invalid-response', 'The provider setup endpoint returned an unsupported provider.')
      if (data.host !== undefined && typeof data.host !== 'string') throw new ApiClientError('invalid-response', 'The provider setup endpoint returned an invalid host.')
      if (data.model !== undefined && typeof data.model !== 'string') throw new ApiClientError('invalid-response', 'The provider setup endpoint returned an invalid model.')
      if (data.lastTestedAt !== undefined && typeof data.lastTestedAt !== 'string') throw new ApiClientError('invalid-response', 'The provider setup endpoint returned an invalid test date.')
      if (data.lastTestLatencyMs !== undefined && (typeof data.lastTestLatencyMs !== 'number' || !Number.isFinite(data.lastTestLatencyMs))) throw new ApiClientError('invalid-response', 'The provider setup endpoint returned invalid test latency.')
      return data as unknown as ProviderSetupStatus
    },
    async testProvider(body) {
      const value = await this.postJson('/api/v1/providers/test', body, 30_000)
      if (!isRecord(value) || !isRecord(value.data)) throw new ApiClientError('invalid-response', 'The provider test endpoint returned an unexpected response.')
      const data = value.data
      if (typeof data.ok !== 'boolean' || (data.provider !== 'openai' && data.provider !== 'openrouter') || typeof data.host !== 'string' || typeof data.model !== 'string') throw new ApiClientError('invalid-response', 'The provider test endpoint returned invalid status fields.')
      if (data.testId !== undefined && typeof data.testId !== 'string') throw new ApiClientError('invalid-response', 'The provider test endpoint returned an invalid test ID.')
      if (data.latencyMs !== undefined && (typeof data.latencyMs !== 'number' || !Number.isFinite(data.latencyMs))) throw new ApiClientError('invalid-response', 'The provider test endpoint returned invalid latency.')
      if (data.error !== undefined && (!isRecord(data.error) || typeof data.error.kind !== 'string' || typeof data.error.message !== 'string')) throw new ApiClientError('invalid-response', 'The provider test endpoint returned an invalid error.')
      return data as unknown as ProviderTestResponse
    },
    async saveProvider(body) {
      const value = await this.postJson('/api/v1/providers/save', body)
      if (!isRecord(value) || !isRecord(value.data) || value.data.saved !== true || typeof value.data.restartRequired !== 'boolean' || (value.data.provider !== 'openai' && value.data.provider !== 'openrouter') || typeof value.data.host !== 'string' || typeof value.data.model !== 'string') {
        throw new ApiClientError('invalid-response', 'The provider save endpoint returned an unexpected response.')
      }
      return value.data as unknown as ProviderSaveResponse
    },
    async grantProjectConsent() { return this.postJson('/api/v1/egress/grant', { confirm: true }) },
    async revokeProjectConsent() { return this.postJson('/api/v1/egress/revoke', { confirm: true }) },
    async revokeBindingConsent() { return this.postJson('/api/v1/providers/revoke-binding-consent', { confirm: true }) },
    async deleteProvider() { return this.postJson('/api/v1/providers/delete', { confirm: true }) },
    async postJson(path, body, timeoutOverrideMs) {
      if (!/^\/api\/v1\/[a-z0-9]+(?:-[a-z0-9]+)*(?:\/[a-z0-9]+(?:-[a-z0-9]+)*)*$/.test(path)) {
        throw new ApiClientError('invalid-response', 'Mutation paths must be exact versioned API paths.')
      }
      return request(path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }, timeoutOverrideMs)
    },
  }
}
