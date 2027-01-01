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
