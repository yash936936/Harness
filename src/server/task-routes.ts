import type { Context } from 'cordis'
import { LocalApiRouteError, type LocalApiHandler, type LocalApiMutationRoute } from './local-api.js'
import type { SessionEvent } from '../bundles/session-log/types.js'
import { COMMAND_TOOL } from '../bundles/tools-local/index.js'
import { LIST_TOOL, SEARCH_TOOL } from '../bundles/retrieval-tools/index.js'
import { TaskConflictError, TaskStoreError, type SQLiteTaskStore, type TaskRecord } from './task-store.js'
import type { SQLiteSessionIndexStore } from './session-index-store.js'

export function summarizeTaskSessionEvent(event: SessionEvent): Readonly<Record<string, string | number | boolean | null>> {
  const data = isRecord(event.data) ? event.data : {}
  const summary: Record<string, string | number | boolean | null> = {}
  const copyString = (key: string, max = 256) => {
    const value = data[key]
    if (typeof value === 'string') summary[key] = value.slice(0, max)
  }
  const copyNumber = (key: string) => {
    const value = data[key]
    if (typeof value === 'number' && Number.isFinite(value)) summary[key] = value
  }
  const copyBoolean = (key: string) => {
    const value = data[key]
    if (typeof value === 'boolean') summary[key] = value
  }
  switch (event.type) {
    case 'session.fork':
      copyString('fromSession', 128)
      copyNumber('atSeq')
      return summary
    case 'plan.created': {
      const plan = isRecord(data.plan) ? data.plan : {}
      summary.subtaskCount = Array.isArray(plan.subtasks) ? plan.subtasks.length : 0
      copyNumber('attempts')
      return summary
    }
    case 'plan.rejected': {
      copyNumber('attempts')
      summary.errorCount = Array.isArray(data.errors) ? data.errors.length : 0
      return summary
    }
    case 'execute.started': {
      const plan = isRecord(data.plan) ? data.plan : {}
      summary.subtaskCount = Array.isArray(plan.subtasks) ? plan.subtasks.length : 0
      copyString('onFailure', 16)
      copyNumber('retries')
      return summary
    }
    case 'execute.finished':
      copyString('status', 32)
      copyBoolean('aborted')
      copyBoolean('auditComplete')
      return summary
    case 'subtask.started':
    case 'subtask.completed':
    case 'subtask.failed':
    case 'subtask.blocked':
    case 'subtask.not-run':
      copyString('id', 128)
      copyString('status', 32)
      copyNumber('attempts')
      copyNumber('steps')
      copyString('reason', 500)
      summary.blockedByCount = Array.isArray(data.blockedBy) ? data.blockedBy.length : 0
      return summary
    case 'tool.call':
    case 'tool.result':
      copyString('name', 128)
      copyString('actionClass', 32)
      copyString('outcome', 32)
      copyString('errorKind', 32)
      copyBoolean('ok')
      return summary
    case 'model.request':
    case 'model.response':
    case 'model.error':
      copyString('provider', 64)
      copyString('model', 128)
      copyString('stopReason', 32)
      copyString('kind', 64)
      copyNumber('attempt')
      copyBoolean('retryable')
      return summary
    case 'approval.pending':
      copyString('id', 64)
      copyString('tool', 128)
      copyString('class', 32)
      copyString('reason', 500)
      copyNumber('score')
      return summary
    case 'approval.resolved':
      copyString('id', 64)
      copyString('tool', 128)
      copyString('outcome', 32)
      copyString('by', 128)
      copyString('note', 500)
      return summary
    case 'task.started':
    case 'task.plan-ready':
    case 'task.completed':
    case 'task.failed':
    case 'task.cancelled':
    case 'task.cancel_requested':
      copyString('taskId', 64)
      copyNumber('version')
      copyNumber('subtasks')
      copyNumber('attempts')
      copyBoolean('auditComplete')
      copyString('reason', 500)
      copyString('error', 500)
      return summary
    default:
      return {}
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

export async function reconcileSessionIndex(
  ctx: Context,
  store: SQLiteSessionIndexStore,
  projectId: string,
  sessionId: string,
  maxEvents = 1_000,
): Promise<void> {
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1 || maxEvents > 1_000) throw new RangeError('session index reconciliation batch must be from 1 to 1000')
  const resumed = await ctx.log.resume(sessionId)
  const sourceLastSeq = resumed.nextSeq - 1
  const checkpoint = await store.getCheckpoint(projectId, sessionId)
  const fromSeq = (checkpoint?.lastSeq ?? 0) + 1
  if (fromSeq > sourceLastSeq) return
  if (sourceLastSeq > maxEvents && checkpoint?.nextByteOffset === undefined) {
    throw new LocalApiRouteError(503, 'internal_error', 'session index recovery requires a byte-offset checkpoint; unbounded cold backfill is disabled')
  }
  const toSeq = Math.min(sourceLastSeq, fromSeq + maxEvents - 1)
  const missing = await ctx.log.readRange(sessionId, fromSeq, toSeq, checkpoint?.nextByteOffset)
  if (missing.length !== toSeq - fromSeq + 1) throw new Error('session index reconciliation found an incomplete source range')
  let nextByteOffset = checkpoint?.nextByteOffset ?? 0
  for (const event of missing) {
    nextByteOffset += Buffer.byteLength(JSON.stringify(event), 'utf8') + 1
    await store.append(projectId, event, summarizeTaskSessionEvent(event), nextByteOffset)
  }
}

const TASK_RESPONSE_TEXT_LIMIT = 4_096

function dto(task: TaskRecord): TaskRecord & { promptTruncated: boolean; resultTruncated: boolean; errorTruncated: boolean } {
  return {
    ...task,
    prompt: task.prompt.slice(0, TASK_RESPONSE_TEXT_LIMIT),
    promptTruncated: task.prompt.length > TASK_RESPONSE_TEXT_LIMIT,
    ...(task.result !== undefined ? {
      result: task.result.slice(0, TASK_RESPONSE_TEXT_LIMIT),
      resultTruncated: task.result.length > TASK_RESPONSE_TEXT_LIMIT,
    } : { resultTruncated: false }),
    ...(task.error !== undefined ? {
      error: task.error.slice(0, TASK_RESPONSE_TEXT_LIMIT),
      errorTruncated: task.error.length > TASK_RESPONSE_TEXT_LIMIT,
    } : { errorTruncated: false }),
  }
}

function mapStoreError(error: unknown): never {
  if (error instanceof TaskConflictError) throw new LocalApiRouteError(409, 'conflict', error.message)
  if (error instanceof TaskStoreError && /not found/.test(error.message)) throw new LocalApiRouteError(404, 'not_found', 'task was not found')
  if (error instanceof TypeError || error instanceof RangeError) throw new LocalApiRouteError(400, 'invalid_request', 'task request is invalid')
  throw error
}

function listQuery(query: Readonly<Record<string, string>> | undefined): { limit: number; cursor?: string } {
  const value = query ?? {}
  if (Object.keys(value).some((key) => key !== 'limit' && key !== 'cursor')) throw new LocalApiRouteError(400, 'invalid_request', 'task query contains an unsupported field')
  const limit = value.limit === undefined ? 25 : Number(value.limit)
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50) throw new LocalApiRouteError(400, 'invalid_request', 'task page limit must be from 1 to 50')
  if (value.cursor !== undefined && (value.cursor.length > 512 || !/^[A-Za-z0-9_-]+$/.test(value.cursor))) throw new LocalApiRouteError(400, 'invalid_request', 'task cursor is invalid')
  return { limit, ...(value.cursor ? { cursor: value.cursor } : {}) }
}

function taskIdQuery(query: Readonly<Record<string, string>> | undefined): string {
  const value = query ?? {}
  if (Object.keys(value).length !== 1 || typeof value.id !== 'string' || !/^[0-9a-f-]{36}$/i.test(value.id)) {
    throw new LocalApiRouteError(400, 'invalid_request', 'task detail requires a valid id')
  }
  return value.id
}

export function createTaskReadRoutes(ctx: Context, store: SQLiteTaskStore, projectId: string, sessions: SQLiteSessionIndexStore): Readonly<Record<string, LocalApiHandler>> {
  return {
    '/api/v1/tasks': async ({ request }) => {
      try {
        const page = await store.page(projectId, listQuery(request.query))
        return { items: page.items.map(dto), ...(page.nextCursor ? { nextCursor: page.nextCursor } : {}) }
      } catch (error) { return mapStoreError(error) }
    },
    '/api/v1/tasks/events': async ({ request }) => {
      const query = request.query ?? {}
      if (Object.keys(query).some((key) => !['taskId', 'limit', 'afterSeq'].includes(key)) ||
          typeof query.taskId !== 'string' || !/^[0-9a-f-]{36}$/i.test(query.taskId)) {
        throw new LocalApiRouteError(400, 'invalid_request', 'task timeline requires a valid taskId')
      }
      const limit = query.limit === undefined ? 25 : Number(query.limit)
      const afterSeq = query.afterSeq === undefined ? 0 : Number(query.afterSeq)
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > 50 || !Number.isSafeInteger(afterSeq) || afterSeq < 0) {
        throw new LocalApiRouteError(400, 'invalid_request', 'task timeline limit or afterSeq is invalid')
      }
      const task = await store.get(projectId, query.taskId)
      if (!task) throw new LocalApiRouteError(404, 'not_found', 'task was not found')
      await reconcileSessionIndex(ctx, sessions, projectId, task.sessionId)
      const page = await sessions.pageEvents(projectId, task.sessionId, { limit, afterSeq })
      return {
        items: page.items.map((event) => ({
          id: task.sessionId + ':' + event.seq,
          seq: event.seq,
          ts: event.ts,
          type: event.type,
          summary: event.summary,
        })),
        ...(page.nextAfterSeq !== undefined ? { nextAfterSeq: page.nextAfterSeq } : {}),
      }
    },
    '/api/v1/tasks/detail': async ({ request }) => {
      const id = taskIdQuery(request.query)
      const task = await store.get(projectId, id)
      if (!task) throw new LocalApiRouteError(404, 'not_found', 'task was not found')
      return { task: dto(task) }
    },
  }
}

export interface TaskMutationRuntime {
  accepting: boolean
  activeCreations: number
  waiters: Set<() => void>
}

export function createTaskMutationRoutes(
  ctx: Context,
  store: SQLiteTaskStore,
  projectId: string,
  controllers: Map<string, AbortController>,
  sessions: SQLiteSessionIndexStore,
  activeRuns: Set<Promise<void>> = new Set(),
  runtime?: TaskMutationRuntime,
): Readonly<Record<string, LocalApiMutationRoute>> {
  const run = async (task: TaskRecord): Promise<void> => {
    const controller = new AbortController()
    controllers.set(task.id, controller)
    try {
      const queued = await store.get(projectId, task.id)
      if (!queued || queued.status !== 'queued') return
      let running: TaskRecord
      try {
        running = await store.transition({ projectId, taskId: task.id, expectedVersion: queued.version, to: 'running' })
      } catch (error) {
        if (error instanceof TaskConflictError) return
        throw error
      }
      try {
        await ctx.log.append(task.sessionId, 'task.started', { taskId: task.id, version: running.version }, 'ui-task')
        const hostProcessTools = new Set([COMMAND_TOOL, SEARCH_TOOL, LIST_TOOL])
        const allowedTools = ctx.tools.list().map((tool) => tool.name).filter((name) => !hostProcessTools.has(name))
        const planned = await ctx.orchestrator.plan({
          sessionId: task.sessionId,
          taskId: task.id,
          task: task.prompt,
          tools: allowedTools,
          ...(task.provider ? { provider: task.provider } : {}),
          ...(task.model ? { model: task.model } : {}),
          signal: controller.signal,
        })
        await ctx.log.append(task.sessionId, 'task.plan-ready', { taskId: task.id, subtasks: planned.plan.subtasks.length, attempts: planned.attempts }, 'ui-task')
        const execution = await ctx.orchestrator.execute(planned.plan, {
          sessionId: task.sessionId,
          taskId: task.id,
          allowedTools,
          ...(task.provider ? { provider: task.provider } : {}),
          ...(task.model ? { model: task.model } : {}),
          signal: controller.signal,
        })
        const result = Object.entries(execution.outputs).map(([id, text]) => `${id}: ${text}`).join('\n\n').slice(0, 16_000)
        const latest = await store.get(projectId, task.id)
        if (!latest || !['running', 'cancel_requested'].includes(latest.status)) return
        if (controller.signal.aborted || latest.status === 'cancel_requested') {
          await store.transition({ projectId, taskId: task.id, expectedVersion: latest.version, to: 'cancelled' })
          await ctx.log.append(task.sessionId, 'task.cancelled', { taskId: task.id }, 'ui-task')
        } else if (execution.status === 'completed' && execution.audit.complete) {
          const safeResult = ctx.egress.redactValue(result)
          await store.transition({ projectId, taskId: task.id, expectedVersion: latest.version, to: 'completed', result: typeof safeResult === 'string' ? safeResult : String(safeResult) })
          await ctx.log.append(task.sessionId, 'task.completed', { taskId: task.id, auditComplete: true }, 'ui-task')
        } else {
          const reason = execution.audit.complete ? 'one or more subtasks failed' : 'execution audit is incomplete'
          await store.transition({ projectId, taskId: task.id, expectedVersion: latest.version, to: 'failed', error: reason })
          await ctx.log.append(task.sessionId, 'task.failed', { taskId: task.id, reason }, 'ui-task')
        }
      } catch (error) {
        const latest = await store.get(projectId, task.id)
        if (latest && ['running', 'cancel_requested'].includes(latest.status)) {
          if (controller.signal.aborted || latest.status === 'cancel_requested') {
            await store.transition({ projectId, taskId: task.id, expectedVersion: latest.version, to: 'cancelled' })
            await ctx.log.append(task.sessionId, 'task.cancelled', { taskId: task.id }, 'ui-task')
          } else {
            const raw = error instanceof Error ? error.message : 'task execution failed'
            const safe = ctx.egress.redactValue(raw)
            const message = (typeof safe === 'string' ? safe : 'task execution failed').slice(0, 2_000)
            await store.transition({ projectId, taskId: task.id, expectedVersion: latest.version, to: 'failed', error: message })
            await ctx.log.append(task.sessionId, 'task.failed', { taskId: task.id, error: message }, 'ui-task')
          }
        }
      }
    } catch (error) {
      const latest = await store.get(projectId, task.id).catch(() => undefined)
      if (latest && ['running', 'cancel_requested'].includes(latest.status)) {
        const cancelled = controller.signal.aborted || latest.status === 'cancel_requested'
        await store.transition({ projectId, taskId: task.id, expectedVersion: latest.version, to: cancelled ? 'cancelled' : 'failed', ...(cancelled ? {} : { error: 'task runtime failed before execution completed' }) }).catch(() => undefined)
      }
    } finally {
      if (controllers.get(task.id) === controller) controllers.delete(task.id)
    }
  }

  return {
    '/api/v1/tasks/create': {
      validate(body) {
        return isRecord(body) &&
          Object.keys(body).every((key) => ['prompt', 'idempotencyKey', 'provider', 'model', 'sessionId'].includes(key)) &&
          typeof body.prompt === 'string' && body.prompt.trim().length > 0 && body.prompt.length <= 16_000 &&
          typeof body.idempotencyKey === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(body.idempotencyKey) &&
          (body.provider === undefined || (typeof body.provider === 'string' && body.provider.length <= 128)) &&
          (body.model === undefined || (typeof body.model === 'string' && body.model.length <= 256)) &&
          (body.sessionId === undefined || (typeof body.sessionId === 'string' && /^[0-9a-f-]{36}$/i.test(body.sessionId)))
      },
      async handle({ request }) {
        if (runtime && !runtime.accepting) throw new LocalApiRouteError(503, 'internal_error', 'task service is shutting down')
        if (runtime) runtime.activeCreations++
        try {
          const body = request.body as { prompt: string; idempotencyKey: string; provider?: string; model?: string; sessionId?: string }
          if (body.provider && !ctx.llm.has(body.provider)) throw new LocalApiRouteError(400, 'invalid_request', 'provider is not registered in the active profile')
          const redacted = ctx.egress.redactValue(body.prompt)
          if (typeof redacted !== 'string' || !redacted.trim()) throw new LocalApiRouteError(400, 'invalid_request', 'task prompt is invalid after redaction')
          try {
            if (body.sessionId && !await sessions.get(projectId, body.sessionId)) throw new LocalApiRouteError(404, 'not_found', 'source session was not found')
            const created = await store.create({
              projectId,
              sessionId: body.sessionId ?? ctx.log.create(),
              idempotencyKey: body.idempotencyKey,
              prompt: redacted,
              ...(body.provider ? { provider: body.provider } : {}),
              ...(body.model ? { model: body.model } : {}),
            })
            if (created.created) {
              const execution = run(created.task)
              activeRuns.add(execution)
              void execution.then(() => activeRuns.delete(execution), () => activeRuns.delete(execution))
            }
            return { task: dto(created.task), created: created.created }
          } catch (error) { return mapStoreError(error) }
        } finally {
          if (runtime) {
            runtime.activeCreations--
            if (runtime.activeCreations === 0) {
              for (const resolve of runtime.waiters) resolve()
              runtime.waiters.clear()
            }
          }
        }
      },
    },
    '/api/v1/tasks/cancel': {
      validate(body) {
        return isRecord(body) && Object.keys(body).every((key) => ['id', 'expectedVersion'].includes(key)) &&
          typeof body.id === 'string' && /^[0-9a-f-]{36}$/i.test(body.id) &&
          typeof body.expectedVersion === 'number' && Number.isSafeInteger(body.expectedVersion) && body.expectedVersion > 0
      },
      async handle({ request }) {
        const body = request.body as { id: string; expectedVersion: number }
        try {
          const task = await store.requestCancel(projectId, body.id, body.expectedVersion)
          if (task.status === 'cancel_requested') controllers.get(task.id)?.abort(new Error('task cancellation requested'))
          await ctx.log.append(task.sessionId, task.status === 'cancelled' ? 'task.cancelled' : 'task.cancel_requested', { taskId: task.id }, 'ui-task')
          return { task: dto(task) }
        } catch (error) { return mapStoreError(error) }
      },
    },
  }
}
