import { COMMANDS, expandCommand, loadCustomCommands, parseCommand } from './commands'
import { renderMarkdown } from './markdown'
import { describeChange, type ChangeView } from './diff'
import { ApiClientError, type ApiClient, type ApprovalItem, type TaskRecord } from './api'

const DONE = ['completed', 'failed', 'cancelled', 'interrupted']
const POLL_MS = 1000

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

/** Orchestrator results are prefixed with internal subtask ids ("s1: …"); people do not need them. */
export function readableResult(result: string): string {
  return result.replace(/^s\d{1,3}: /gm, '')
}

function showChange(target: HTMLElement, change: ChangeView): void {
  const sign = { same: '  ', add: '+ ', remove: '- ' }
  target.replaceChildren(el('strong', 'diff-line', `${change.note}: ${change.path}`),
    ...change.lines.map((line) => el('span', `diff-line diff-${line.kind}`, sign[line.kind] + line.text)))
}

/** One conversation over the existing task API. Everything is written with textContent, never as markup. */
export interface Chat { root: HTMLElement; history: HTMLElement; newChat(): void; refresh(): Promise<void> }

export function createChat(api: ApiClient, openSetup: () => void = () => {}, show: () => void = () => {}): Chat {
  const root = el('section', 'chat')
  const log = el('div', 'chat-log')
  const form = el('form', 'chat-composer')
  const input = el('textarea')
  const send = el('button', 'button button-primary', 'Send')
  const models = el('select', 'chat-model')
  const history = el('div', 'chat-history')
  const notice = el('p', 'muted')
  const picker = el('input')
  const attach = el('button', 'chat-attach', '+')
  const chips = el('div', 'chat-chips')
  let attached: string[] = []
  let sessionId: string | undefined
  let busy = false
  let provider: string | undefined
  let running: TaskRecord | undefined
  let last: TaskRecord | undefined

  log.setAttribute('aria-live', 'polite')
  input.rows = 2
  input.maxLength = 8000
  input.placeholder = 'Write a message, drop files here, or type /help'
  input.setAttribute('aria-label', 'Message')
  send.type = 'submit'
  models.setAttribute('aria-label', 'Model provider')
  models.addEventListener('change', () => { provider = models.value || undefined })
  notice.setAttribute('role', 'status')
  const actions = el('div', 'runtime-actions')
  picker.type = 'file'
  picker.multiple = true
  picker.hidden = true
  attach.type = 'button'
  attach.title = 'Attach text files (saved into uploads/ in your project)'
  attach.setAttribute('aria-label', 'Attach files')
  actions.append(attach, models, send)
  form.append(chips, input, actions, picker, notice)
  const hello = el('h2', 'chat-hello', 'What should we work on?')
  const disclaimer = el('p', 'chat-disclaimer', 'Models can make mistakes. Check every change before you approve it.')
  root.append(hello, log, form, disclaimer)
  const showChips = () => {
    chips.replaceChildren(...attached.map((path) => {
      const chip = el('button', 'chat-chip', `${path} ×`)
      chip.type = 'button'
      chip.addEventListener('click', () => { attached = attached.filter((other) => other !== path); showChips() })
      return chip
    }))
  }
  attach.addEventListener('click', () => picker.click())
  const upload = async (files: File[]) => {
    notice.textContent = files.length > 5 ? 'Only the first 5 files were taken.' : ''
    for (const file of files.slice(0, 5)) {
      try {
        if (file.size > 256 * 1024) { notice.textContent = `${file.name} is over 256 KB.`; continue }
        let binary = ''
        for (const byte of new Uint8Array(await file.arrayBuffer())) binary += String.fromCharCode(byte)
        attached.push((await api.uploadFile({ name: file.name, data: btoa(binary) })).path)
        showChips()
      } catch (error) { notice.textContent = reason(error) }
    }
  }
  picker.addEventListener('change', () => { void upload(Array.from(picker.files ?? [])).then(() => { picker.value = '' }) })
  // Drop anywhere on the conversation. Without preventDefault the browser would open the file instead.
  const dragsFiles = (event: DragEvent) => event.dataTransfer?.types.includes('Files') === true
  root.addEventListener('dragover', (event) => { if (dragsFiles(event)) { event.preventDefault(); root.classList.add('chat-dropping') } })
  root.addEventListener('dragleave', (event) => { if (!root.contains(event.relatedTarget as Node | null)) root.classList.remove('chat-dropping') })
  root.addEventListener('drop', (event) => {
    if (!dragsFiles(event)) return
    event.preventDefault()
    root.classList.remove('chat-dropping')
    void upload(Array.from(event.dataTransfer!.files))
  })

  const reason = (error: unknown) => error instanceof ApiClientError ? error.message : 'Harness could not be reached.'
  // Send stays enabled so that /stop can be typed while a task runs.
  const setBusy = (value: boolean) => { busy = value; models.disabled = value }
  const say = (text: string) => { hello.hidden = true; log.append(el('article', 'chat-system', text)); log.scrollTop = log.scrollHeight }
  const startOver = () => { sessionId = undefined; last = undefined; log.replaceChildren(); notice.textContent = ''; attached = []; showChips(); hello.hidden = false }

  async function revertLast(task: TaskRecord): Promise<void> {
    try {
      const { restored, skipped } = await api.revertTask({ id: task.id })
      const parts = [restored.length ? `Reverted: ${restored.join(', ')}.` : 'Nothing was reverted.']
      if (skipped.length) parts.push(`Left alone because they changed since: ${skipped.join(', ')}.`)
      say(parts.join(' '))
    } catch (error) { say(reason(error)) }
  }

  const stopRunning = () => {
    if (!running) return say('Nothing is running.')
    void api.cancelTask({ id: running.id, expectedVersion: running.version }).catch((error) => say(reason(error)))
  }

  async function command(name: string, argument: string): Promise<void> {
    if (name === 'help') return say([...COMMANDS.map(([usage, what]) => `${usage.padEnd(16)}${what}`), ...Object.keys(loadCustomCommands()).map((name) => `/${name}`.padEnd(16) + 'Your command')].join('\n'))
    if (name === 'stop') return stopRunning()
    if (name === 'setup') return openSetup()
    if (busy) return say('Wait for the task to finish, or type /stop.')
    if (name === 'new') return startOver()
    if (name === 'revert') return last ? revertLast(last) : say('There is no finished task to revert.')
    if (name === 'models' || name === 'model') {
      const loaded = (await api.getProviders().catch(() => undefined))?.providers
      if (!loaded) return say('The provider list could not be loaded.')
      if (name === 'models' || !argument) return say(loaded.length ? `Loaded: ${loaded.join(', ')}. In use: ${provider ?? 'default'}.` : 'No model is set up. Type /setup.')
      if (argument !== 'default' && !loaded.includes(argument)) return say(`"${argument}" is not loaded. Type /models.`)
      provider = argument === 'default' ? undefined : argument
      return say(`Using ${argument} from now on.`)
    }
    say(`Unknown command /${name}. Type /help.`)
  }

  function approvalCard(approval: ApprovalItem): HTMLElement {
    const card = el('div', 'chat-approval')
    const preview = el('pre', 'task-output', 'Loading the full change…')
    const approve = el('button', 'button button-primary', 'Approve')
    const deny = el('button', 'button button-danger', 'Deny')
    approve.type = deny.type = 'button'
    // Nothing can be approved before all of it is on screen.
    approve.disabled = true
    const buttons = el('div', 'runtime-actions')
    buttons.append(approve, deny)
    card.append(el('strong', '', `Harness wants to use ${approval.tool}`), preview, buttons)
    void (async () => {
      try {
        let offset: number | undefined = 0
        let text = ''
        while (offset !== undefined) {
          const page: Awaited<ReturnType<ApiClient['getApprovalContent']>> = await api.getApprovalContent(approval.id, offset)
          text += page.chunks.join('')
          offset = page.nextOffsetBytes
        }
        const change = describeChange(approval.tool, text)
        if (change) showChange(preview, change)
        else preview.textContent = text
        approve.disabled = false
      } catch (error) { preview.textContent = `The change could not be loaded: ${reason(error)}` }
    })()
    const decide = async (value: boolean) => {
      approve.disabled = deny.disabled = true
      try {
        await api.resolveApproval({ id: approval.id, expectedVersion: approval.version, approve: value })
        card.replaceChildren(el('span', 'muted', `${value ? 'Approved' : 'Denied'}: ${approval.tool}`))
      } catch (error) {
        deny.disabled = false
        notice.textContent = reason(error)
      }
    }
    approve.addEventListener('click', () => void decide(true))
    deny.addEventListener('click', () => void decide(false))
    return card
  }

  async function follow(task: TaskRecord, reply: HTMLElement): Promise<void> {
    const status = el('p', 'muted')
    const stop = el('button', 'button button-secondary', 'Stop')
    const shown = new Set<string>()
    let current = task
    let seen = 0
    const steps = el('div', 'chat-steps')
    stop.type = 'button'
    stop.addEventListener('click', () => {
      void api.cancelTask({ id: current.id, expectedVersion: current.version }).catch((error) => { notice.textContent = reason(error) })
    })
    reply.append(steps, status, stop)
    const showSteps = async () => {
      const page = await api.getTaskEvents(current.id, { afterSeq: seen, limit: 50 }).catch(() => undefined)
      for (const event of page?.items ?? []) {
        seen = event.seq
        if (event.type === 'tool.call') steps.append(el('div', 'muted', `→ ${String(event.summary.name)}`))
        if (event.type === 'tool.result' && event.summary.ok === false) steps.append(el('div', 'chat-error', `✗ ${String(event.summary.name)} failed`))
      }
    }
    while (!DONE.includes(current.status)) {
      status.textContent = current.status === 'waiting_approval' ? 'Waiting for your approval' : 'Working…'
      if (current.status === 'waiting_approval') {
        const pending = await api.getApprovals({ limit: 1 }).catch(() => undefined)
        for (const approval of pending?.items ?? []) {
          // Approvals are filed under a sub-agent's session. One task runs at a time, so a waiting task owns what is pending.
          if (shown.has(approval.id)) continue
          shown.add(approval.id)
          reply.insertBefore(approvalCard(approval), status)
          log.scrollTop = log.scrollHeight
        }
      }
      await showSteps()
      await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      current = await api.getTask(current.id).catch(() => current)
      running = current
    }
    await showSteps()
    stop.remove()
    status.textContent = current.status
    if (current.error) reply.append(el('p', 'chat-error', current.error))
    if (current.result) reply.append(renderMarkdown(readableResult(current.result)))
    const revert = el('button', 'button button-secondary', 'Revert file changes')
    revert.type = 'button'
    revert.addEventListener('click', () => {
      void api.revertTask({ id: current.id }).then(({ restored, skipped }) => {
        const parts = [restored.length ? `Reverted: ${restored.join(', ')}.` : 'Nothing was reverted.']
        if (skipped.length) parts.push(`Left alone because they changed since: ${skipped.join(', ')}.`)
        reply.append(el('p', 'muted', parts.join(' ')))
      }).catch((error) => { notice.textContent = reason(error) })
    })
    reply.append(revert)
  }

  async function submit(): Promise<void> {
    const typed = input.value.trim()
    if (!typed) return
    const prompt = expandCommand(typed, loadCustomCommands())
    const slash = parseCommand(prompt)
    if (slash) { input.value = ''; return command(slash.name, slash.argument) }
    if (busy) { notice.textContent = 'A task is running. Wait for it, or type /stop.'; return }
    setBusy(true)
    notice.textContent = ''
    try {
      const sent = attached.length ? `${prompt}\n\nAttached files (read them with read_file):\n${attached.join('\n')}` : prompt
      const { task } = await api.createTask({ prompt: sent, idempotencyKey: crypto.randomUUID(), ...(provider ? { provider } : {}), ...(sessionId ? { sessionId } : {}) })
      sessionId = task.sessionId
      input.value = ''
      attached = []
      showChips()
      hello.hidden = true
      const reply = el('article', 'chat-reply')
      log.append(el('article', 'chat-user', sent), reply)
      log.scrollTop = log.scrollHeight
      running = task
      await follow(task, reply)
      last = running
      running = undefined
      void refresh()
      log.scrollTop = log.scrollHeight
    } catch (error) {
      notice.textContent = reason(error)
    } finally { setBusy(false) }
  }

  form.addEventListener('submit', (event) => { event.preventDefault(); void submit() })
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); void submit() }
  })

  /** Open an earlier conversation from its stored tasks. */
  async function open(id: string, tasks: TaskRecord[]): Promise<void> {
    if (busy) { notice.textContent = 'Wait for the running task, or type /stop.'; return }
    show()
    startOver()
    sessionId = id
    hello.hidden = true
    for (const item of tasks) {
      const task = await api.getTask(item.id).catch(() => item)
      const reply = el('article', 'chat-reply')
      if (task.result) reply.append(renderMarkdown(readableResult(task.result)))
      if (task.error) reply.append(el('p', 'chat-error', task.error))
      if (!task.result && !task.error) reply.append(el('p', 'muted', task.status))
      log.append(el('article', 'chat-user', task.prompt), reply)
      last = task
    }
    log.scrollTop = log.scrollHeight
  }

  async function refresh(): Promise<void> {
    const [page, loaded] = await Promise.all([api.getTasks({ limit: 50 }).catch(() => undefined), api.getProviders().catch(() => undefined)])
    models.replaceChildren(new Option('Default model', ''), ...(loaded?.providers ?? []).map((name) => new Option(name, name)))
    models.value = provider && loaded?.providers.includes(provider) ? provider : ''
    const sessions = new Map<string, TaskRecord[]>()
    for (const task of page?.items ?? []) sessions.set(task.sessionId, [task, ...(sessions.get(task.sessionId) ?? [])])
    history.replaceChildren(...[...sessions].map(([id, tasks]) => {
      tasks.sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      const button = el('button', 'chat-history-item', tasks[0]!.prompt.split('\n')[0]!.slice(0, 60))
      button.type = 'button'
      button.addEventListener('click', () => void open(id, tasks))
      return button
    }))
  }

  return { root, history, newChat: () => { if (!busy) { show(); startOver(); input.focus() } }, refresh }
}
