# Prototype human-evaluation evidence

**Status: BLOCKED-HUMAN.** No sessions or labels are fabricated here. The tracked root `labels.json` currently contains only three `good` labels; it does not meet D-109 (10+ labels and both classes) and is not accepted as evaluation evidence.

Create at least 10 distinct real model-driven sessions through npm run harness -- code; use 20 or more if that many already exist. Use varied, non-sensitive tasks, including both successful and unsuccessful outcomes. The owner is the single labeler. The model that generated a session must not label it.

1. Record the real session IDs and short task summaries without project secrets.
2. Label using the schema accepted by scripts/eval-calibrate.ts, with both good and bad classes.
3. Perform the Git and hashing steps only inside an explicitly selected remote cloud sandbox. The host-side PowerShell wrapper `scripts/commit-eval-labels.ps1` is disabled under D-117. From the repository root in the remote sandbox, stage the labels file, calculate the staged Git-blob hash, write the sidecar, and commit both files:
   ```sh
   labels="path/to/labels.json"
   git add -- "$labels"
   hash="$(npx tsx scripts/eval-label-provenance.ts --hash-index "$labels")"
   printf '%s  %s\n' "$hash" "$(basename "$labels")" > "$labels.sha256"
   git add -- "$labels.sha256"
   git commit -m "data(eval): commit blinded labels and SHA-256" -- "$labels" "$labels.sha256"
   git status --porcelain -- "$labels" "$labels.sha256"
   ```
   Confirm the final status output is empty. Do not run these commands on the developer host.
4. Only after the commit is clean, run the scorer inside the same remote sandbox. The scorer calls `verifyCommittedLabels()` before producing output; do not inspect scorer output before the label commit.
5. Run `npm run eval -- <logDir> labels.json`; preserve complete output and scorer version.
6. Report raw agreement, class counts, and the human-label-versus-scorer confusion table as **prototype-grade, not calibrated**. There is no minimum agreement percentage.

## Evidence
- Session IDs:
- Labels path:
- SHA-256:
- Commit containing labels and hash:
- Scorer version and output:
- Raw agreement (prototype-grade, not calibrated):
- Confusion table:
- Disagreements and owner notes:
