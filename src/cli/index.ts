#!/usr/bin/env node
// CLI process entry point and argument parsing.
import { TerminalIO } from './io.js'
import { parseArgs } from 'node:util'
import { basename } from 'node:path'
import { runTask } from './run.js'
import { runWizard } from './wizard.js'
import { parseTimeoutMs, runCodeTask, type CodeProvider } from './code.js'
import { runUi } from '../server/start-ui.js'

async function main(): Promise<number> {
  const io = new TerminalIO()
  try {
    if (process.argv[2] === 'ui') {
      const { values } = parseArgs({
        args: process.argv.slice(3),
        options: {
          port: { type: 'string', default: '4173' },
          project: { type: 'string' },
          'project-root': { type: 'string' },
          'approval-timeout-ms': { type: 'string' },
        },
      })
      const port = Number(values.port)
      if (!/^\d+$/.test(values.port!) || !Number.isSafeInteger(port) || port < 0 || port > 65535) {
        io.print('--port must be an integer from 0 to 65535')
        return 2
      }
      const approvalTimeoutMs = values['approval-timeout-ms'] === undefined ? undefined : Number(values['approval-timeout-ms'])
      if (approvalTimeoutMs !== undefined && (!/^\\d+$/.test(values['approval-timeout-ms']!) || !Number.isSafeInteger(approvalTimeoutMs) || approvalTimeoutMs < 1 || approvalTimeoutMs > 2_147_483_647)) {
        io.print('--approval-timeout-ms must be an integer from 1 to 2147483647')
        return 2
      }
      await runUi(io, {
        port,
        ...(approvalTimeoutMs !== undefined ? { approvalTimeoutMs } : {}),
        ...(values.project ? { projectId: values.project } : {}),
        ...(values['project-root'] ? { projectRoot: values['project-root'] } : {}),
      })
      return 0
    }
    if (process.argv[2] === 'run') {
      const { values, positionals } = parseArgs({
        args: process.argv.slice(3),
        allowPositionals: true,
        options: {
          provider: { type: 'string', default: 'ollama' },
          model: { type: 'string' },
          'base-url': { type: 'string' },
          name: { type: 'string' },
          project: { type: 'string', default: basename(process.cwd()) },
          'daily-limit': { type: 'string' },
        },
      })
      const prompt = positionals.join(' ')
      if (!values.model || !prompt || (values.provider !== 'ollama' && values.provider !== 'openai-compatible')) {
        io.print('usage: npm run harness -- run --model <tag> [--provider ollama|openai-compatible] [--base-url URL] [--name NAME] [--project ID] [--daily-limit N] "<prompt>"')
        return 2
      }
      const dailyLimit = values['daily-limit'] !== undefined ? Number(values['daily-limit']) : undefined
      if (dailyLimit !== undefined && (!Number.isFinite(dailyLimit) || dailyLimit <= 0)) {
        io.print('--daily-limit must be a positive number')
        return 2
      }
      const r = await runTask(io, { prompt, projectId: values.project!, kind: values.provider, model: values.model, baseUrl: values['base-url'], name: values.name, dailyLimit })
      return r.ok ? 0 : 1
    }
    if (process.argv[2] === 'code') {
      const { values, positionals } = parseArgs({
        args: process.argv.slice(3), allowPositionals: true,
        options: {
          provider: { type: 'string', default: 'ollama' },
          model: { type: 'string' },
          'base-url': { type: 'string' },
          project: { type: 'string', default: basename(process.cwd()) },
          sandbox: { type: 'string', default: 'none' },
          'timeout-ms': { type: 'string' },
          'text-tool-calls': { type: 'boolean', default: false },
        },
      })
      const task = positionals.join(' ')
      let timeoutMs: number | undefined
      try {
        timeoutMs = parseTimeoutMs(values['timeout-ms'])
      } catch (error) {
        io.print(error instanceof Error ? error.message : String(error))
        return 2
      }
      if (!values.model || !task || (values.provider !== 'ollama' && values.provider !== 'openrouter') || values.sandbox !== 'none' || (values.provider === 'openrouter' && (timeoutMs !== undefined || values['text-tool-calls']))) {
        io.print('usage: npm run harness -- code --model <tag-or-id> [--provider ollama|openrouter] [--base-url URL] [--project ID] [--sandbox none] [--timeout-ms N (Ollama only)] [--text-tool-calls (Ollama only)] "<task>"')
        return 2
      }
      const result = await runCodeTask(io, {
        task, projectId: values.project!, provider: values.provider as CodeProvider, model: values.model,
        ...(values['base-url'] ? { baseUrl: values['base-url'] } : {}),
        sandbox: 'none',
        ...(timeoutMs !== undefined ? { timeoutMs } : {}),
        ...(values['text-tool-calls'] ? { textToolCalls: true } : {}),
      })
      return result.ok ? 0 : 1
    }
    const result = await runWizard(io)
    return result.aborted ? 1 : 0
  } catch (e) {
    io.print(`Unexpected error: ${e instanceof Error ? e.message : String(e)}`)
    return 1
  } finally {
    io.close()
  }
}

// `process.exitCode = ...` + letting the event loop drain naturally, not `process.exit()`: when
// stdout is piped rather than a real TTY, writes can be asynchronous, and `process.exit()` can
// terminate the process before they actually flush - found by hand running this for real (a
// scripted `WizardIO` in tests never touches real stdout, so nothing in the test suite could have
// caught it). `rl.close()` inside `io.close()` above is what lets the process exit on its own.
main().then((code) => {
  process.exitCode = code
})
