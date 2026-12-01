$ErrorActionPreference = "Stop"
Write-Error "This host-side label commit helper is disabled under D-117. Do not run Git or npx on the developer machine. Perform the D-109 label staging, SHA-256 sidecar creation, commit, and verification steps only inside an explicitly selected remote cloud sandbox, then run the scorer there."
exit 2
