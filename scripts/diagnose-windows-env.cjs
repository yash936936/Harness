#!/usr/bin/env node
// Historical D-031 diagnostic. Its result is preserved in docs/code_logic.md.
// D-117 now prohibits host subprocess probes; do not re-run this diagnostic.
console.error(
  'diagnose-windows-env is disabled: D-117 permits development commands only inside an explicitly selected remote cloud sandbox. ' +
  'The historical Windows environment finding is documented in docs/code_logic.md. No host process was started.',
)
process.exitCode = 2
