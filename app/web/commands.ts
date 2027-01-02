export const COMMANDS = [
  ['/help', 'List commands'],
  ['/new', 'Start a new conversation'],
  ['/models', 'List loaded providers'],
  ['/model <name>', 'Use a provider for the next messages; "default" to reset'],
  ['/stop', 'Stop the running task'],
  ['/revert', 'Undo the file changes of the last task'],
  ['/setup', 'Open model setup'],
] as const

/** Returns undefined for an ordinary message. Paths such as "/src/a.ts is broken" are messages, not commands. */
export function parseCommand(text: string): { name: string; argument: string } | undefined {
  const match = /^\/([a-z]+)(?:\s+(\S+))?\s*$/.exec(text.trim())
  return match ? { name: match[1]!, argument: match[2] ?? '' } : undefined
}

export type CustomCommands = Record<string, string>
const KEY = 'harness-commands'

export function loadCustomCommands(): CustomCommands {
  try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as CustomCommands } catch { return {} }
}

export function saveCustomCommands(commands: CustomCommands): void {
  try { localStorage.setItem(KEY, JSON.stringify(commands)) } catch { /* kept for this visit only */ }
}

/** A custom command is a saved prompt; `$ARGS` is replaced by whatever follows the command name. */
export function expandCommand(text: string, commands: CustomCommands): string {
  const match = /^\/([a-z][a-z0-9-]*)(?:\s+([\s\S]*))?$/.exec(text.trim())
  const template = match && Object.hasOwn(commands, match[1]!) ? commands[match[1]!] : undefined
  return template === undefined ? text : template.replaceAll('$ARGS', () => match![2]?.trim() ?? '')
}
