## 2026-12-01 PR #215 production-default verification

PR #215's production default of 256-row semantic reindex batches passed all 10 CI jobs in run #1644. The 100k-fact p50 RSS delta is 201 MB versus 902 MB in the 64-row baseline; p50 elapsed time is 56.376 s versus 128.245 s. A separate explicit-256 experiment was faster, so use the production-default run as the conservative result and retain run-to-run runtime variation in the performance record.

 