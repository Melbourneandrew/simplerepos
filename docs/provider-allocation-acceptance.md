# Provider allocation and fault acceptance

## Release claim boundary

**Verified:** the application bounds its post-return processing, validates immutable object identities, rejects oversized returned content, and contains typed provider failures. The hosted core Git/browser matrix passed on source `833e1651db3b613ac266458aa16556822f607142`, Worker `222a5132-c749-443f-986d-68c81c2bb8a0`; exact fixtures were removed. This document does not assert that later deployments have repeated those hosted checks. PR #14 owns the independent native-form/OTP repair.

**Not verified:** a provider binding call cannot allocate enough memory to exceed the Worker's isolate limit **before** application code receives the value, including concurrent requests, large trees/commit metadata, and work completing after an application timeout. Therefore the full deployed-runtime allocation-safety claim in Deployment and Readiness ADR-004 remains open. A small successful fixture, a typed simulated `MEMORY_LIMIT`, or a request timeout does not establish that guarantee.

## Evidence and API contract

The locked Wrangler-generated `worker-configuration.d.ts`, `ArtifactsRepo` interface, exposes:

```ts
readBlob(hash: string): Promise<Blob | null>;
readTree(hash: string): Promise<ArtifactsTreeEntry[] | null>;
readCommit(hash: string): Promise<ArtifactsCommitMetadata | null>;
log(opts?: { ref?: string; limit?: number; offset?: number }): Promise<ArtifactsCommitMetadata[]>;
```

There is no caller byte cap, tree pagination, object-size preflight, or AbortSignal argument on these methods. `log` has a count limit (the application requests 51), not a byte cap. The Blob methods document a possible `MEMORY_LIMIT` error when buffering is unsafe; neither the types nor the reviewed API documentation specifies the numeric safe-buffering threshold or an aggregate concurrent-isolate guarantee. A Blob return type does not establish whether every byte is eagerly copied into JS heap; its internal allocation strategy is not assumed here.

Primary sources:

- [Artifacts Workers binding](https://developers.cloudflare.com/artifacts/api/workers-binding/)
- [Artifacts limits](https://developers.cloudflare.com/artifacts/platform/limits/): 32 MiB file, 64 MiB push, 50,000 objects/push, 100,000 entries/folder, 1 GB/new repository and 1 TB/account. Provider quotas are not application memory guarantees or spending caps.
- [Workers limits](https://developers.cloudflare.com/workers/platform/limits/): 128 MiB memory per isolate, shared by requests in that isolate. Multiple permitted objects can coexist; a per-file limit is not an aggregate heap bound.

Recheck these live provider documents when changing dependencies or readiness claims. Application push limits do not bound inflated Git objects, existing repositories or tree/metadata allocations. Compressible data and accumulated commits can exceed the transmitted-request size.

## Existing containment, verified without exhaustion

| Boundary | Enforcement | What it does not prove |
| --- | --- | --- |
| Blob | Check returned Blob type/size before `arrayBuffer`/text decoding; inline 512 KiB, raw 10 MiB | Does not cap the preceding binding call |
| Tree | Reject count >1,000 before schema copying or inspecting entries; bound path/name bytes | Does not cap provider tree-array allocation |
| Commit | Guard parent count and string lengths before schema copying; total encoded metadata <=256 KiB | Does not cap provider metadata decoding/allocation |
| History | Request <=51 results, reject over-count before entry validation; each commit bounded | Count limit is not a provider byte limit; up to 51 valid metadata objects can coexist |
| Request | 15-second/64-call browser budget; capability disposal; prevent subsequent calls after budget exhaustion | Timeout stops waiting but cannot promise cancellation of an in-flight binding RPC |
| Provider error | `MEMORY_LIMIT` maps to typed oversized failure; HTTP errors remain sanitized | Does not prove every dangerous allocation produces that catchable error rather than isolate termination |
| Git transport | Streaming/backpressure, actual 10 MiB push bytes, bounded discovery/report buffers, exchange deadline | Does not bound decompressed Git object sizes at the provider |

`tests/content.test.ts` includes synthetic oversize Blob and sparse-array probes with throwing byte-copy/entry-access methods. They prove rejection occurs before additional application processing **without allocating 32 MiB blobs or 100,000-entry trees**. Existing content tests cover exact accepted byte/entry boundaries. `tests/artifacts.test.ts` covers call/deadline budgeting, malformed advertisement cleanup, and provider error classification. `tests/database/repository-reads.test.ts` covers `MEMORY_LIMIT` through primary authorization and the read coordinator. These are deterministic local fixtures, not remote memory telemetry.

## Safe fault/quota acceptance

Use isolated temporary local D1 and injected providers for lost acknowledgements, malformed upstream reports/refs, deadlines/disconnects, active-count and installation/hour quota races. These exercise actual application policies and transactions without corrupting production refs, consuming shared quotas or forcing provider failure. `npm run test:db` creates/removes only temporary local state; it does not select remote bindings. The individual regression test names and pinned execution counts are recorded in WO-9.

The prior hosted run used bounded disposable users/repositories and fixture-owned near-limit counters. It verified actual Git operations, owner/non-owner isolation, revocation/expiry, content boundaries, pagination, no-refund retry, and missing-provider recovery. Seeded sessions are not OTP evidence. All five fixture identities and seven Artifacts repositories were removed with scoped zero-row/404 readback. Real OTP is owned by Andrew and the sign-in repair conversation, not this acceptance work.

Remote malformed upstream refs, lost provisioning/first-push acknowledgements, deliberate deadline faults, shared quota exhaustion and peak-memory stress are **not** claimed. No live service failure injection or resource exhaustion is authorized by this runbook.

## What can safely close or contain the remaining claim

1. Obtain a provider-supported, documented **pre-materialization** cap or streaming contract for blobs, trees, commits and history, including failure behavior and concurrency implications. Wire it through the shared adapter and test that the cap is enforced before allocation. The current binding exposes no such option; inventing one would not provide protection.
2. If an exact allocation measurement is required, use a separately authorized isolated non-production runtime with supported memory telemetry and conservative stop thresholds. Do not run maximum-size/concurrency stress on the active installation. Current hosted evidence supplies no peak-memory telemetry, so this task cannot honestly claim that measurement.
3. A separately designed streaming Git-object read adapter could potentially enforce an application-owned pre-decode byte ceiling. That is a substantial protocol/architecture change, not a safe small patch to this binding. It requires review of compressed-object expansion, delta chains, object identity and authorization; it is not implemented here.

A semaphore can reduce concurrency but cannot bound one provider allocation or coordinate every isolate; a timeout cannot retroactively prevent allocation. Neither is added as a false safety guarantee. Existing guards are retained and regression-tested. No production behavior, limits, billing, permissions, hostname, or deployment is changed by these tests and documentation. Until stronger evidence exists, report **functional Git compatibility and bounded application processing verified; full provider/isolate allocation safety unverified** rather than full ADR-004 readiness.
