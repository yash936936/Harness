# D-117: this historical Windows process-suspension test is intentionally disabled.
# Its npm test invocation would execute repository development commands on the host.
throw 'BLOCKED by D-117: run repository tests only through GitHub Actions or an explicitly selected remote cloud sandbox.'
