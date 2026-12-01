## 2026-12-01 PR #215 full CI and production-default benchmark verified

CI #1672 (`46596498199`) passed all 10 mandatory jobs, including the full Ubuntu/Windows Node 20.19.0/22.12.0 matrix, docs/failure-ledger, dependency/security, license inventory, architecture benchmark, and `ci-pass`.

The 100,000-fact production-default benchmark used `reindexBatchSize=256` and embedding batches of 64. It measured elapsed p50/p95 55.482/56.072 seconds, sampled RSS-delta p50/p95 196,923,392/198,684,672 bytes, 1,563 embedding requests, and 391 vector upserts with a maximum batch of 256. Compared with the 64-row baseline in CI #1581, p50 elapsed is 56.7% lower and p50 sampled RSS delta is 78.2% lower. This is an end-to-end batch-size comparison; it changes page size and page/lock/checkpoint frequency as well as upsert rows. It does not prove constant-memory behavior or isolate the source of the improvement.

The final Windows compaction test fixture (600 writes, 64-character suffix) passed in 19.462 seconds. It verifies compaction invocation, the 64 KiB sidecar bound, exact 600-event durable history, and restart recovery. The failure-ledger reducer now requires a whole-word `hold`; its regression tests and generated ledger passed CI. No live provider execution was performed.

## 2026-12-01 PR #215 Windows CI correction

CI #1649 failed only on Windows Node 20.19.0 because the semantic sidecar compaction test exceeded 60 seconds. The final fixture uses 600 writes with a 64-character suffix, asserts compaction was called, checks the exact 600-event history and sidecar bound, and verifies restart recovery of revision 599. The test timeout is 120 seconds. The failure-ledger reducer now uses whole-word `hold` matching so `threshold` is not misclassified as an on-hold decision. No production memory behavior changed. The final fixture passed CI #1672; no production memory behavior changed.

## 2026-12-01 PR #215 production-default verification

PR #215 passed all 10 mandatory jobs in CI #1644. The benchmark no longer overrides the reindex batch size and verifies the production default of 256; the focused test checks the persistent page size.

On 100,000 facts, CI #1644 measured 56.376 s p50 / 56.398 s p95 and 200,933,376 B p50 / 203,481,088 B p95 sampled RSS delta. Compared with the 64-row baseline in CI #1581, that is approximately 56% lower p50 elapsed time and 77.7% lower p50 RSS delta. The earlier explicit-256 experiment #1603 was faster (34.056 s p50) but is not the conservative production figure; runtime varied across separate CI runs.

## 2026-12-01 semantic reindex memory result

- CI #1581 established the 100,000-fact baseline at 64-row vector upserts: reindex p50/p95 128.245/128.626 s and sampled RSS-delta p50/p95 902,221,824/904,548,352 B.
- CI #1603 tested `reindexBatchSize=256` with embedding inputs still chunked to at most 64: reindex p50/p95 34.056/34.972 s and sampled RSS-delta p50/p95 193,249,280/194,736,128 B. Vector upsert calls fell from 1,563 to 391 per sample. This also changes source-page size and page/lock/checkpoint frequency, so it is an end-to-end batch-size comparison, not an isolated upsert-size experiment.
- The production default is changed to 256 on the follow-up branch. The benchmark now exercises the default and asserts the observed batch size; a focused regression test checks the default page size. Fresh CI for the production-default change is pending.
- This reduces the measured workload's memory and runtime substantially but does not prove a native leak. Per-fact no-follow range-read allocation churn remains a separate optimization target.
- PR #215 is stacked on PR #209 because it depends on the semantic reindex implementation in that branch.

[object Object]