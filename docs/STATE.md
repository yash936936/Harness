## 2026-12-01 semantic reindex memory result

- CI #1581 established the 100,000-fact baseline at 64-row vector upserts: reindex p50/p95 128.245/128.626 s and sampled RSS-delta p50/p95 902,221,824/904,548,352 B.
- CI #1603 tested `reindexBatchSize=256` with embedding inputs still chunked to at most 64: reindex p50/p95 34.056/34.972 s and sampled RSS-delta p50/p95 193,249,280/194,736,128 B. Vector upsert calls fell from 1,563 to 391 per sample. This also changes source-page size and page/lock/checkpoint frequency, so it is an end-to-end batch-size comparison, not an isolated upsert-size experiment.
- The production default is changed to 256 on the follow-up branch. The benchmark now exercises the default and asserts the observed batch size; a focused regression test checks the default page size. Fresh CI for the production-default change is pending.
- This reduces the measured workload's memory and runtime substantially but does not prove a native leak. Per-fact no-follow range-read allocation churn remains a separate optimization target.
- PR #215 is stacked on PR #209 because it depends on the semantic reindex implementation in that branch.

[object Object]