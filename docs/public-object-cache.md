# Token-free pinned reads and public object reuse

Pinned code, file, raw, commit and history navigation creates no Artifacts transport
tokens. Default and explicit **branch** selectors use one fresh, complete, validated
Git advertisement per operation, selecting only the exact `refs/heads/<name>` match.
They do not use native short-name log results: that API also accepts tags and hashes,
so a successful lookup alone does not prove the requested branch exists. The existing
scoped read-token TTL, exact destination checks, parser bounds and revocation apply.
Discovery failures remain failures, never false missing-branch or empty results.
Canonical commit metadata still comes from `readCommit`.

**Correction to PR31:** production evidence invalidated its full-ref native-log
assumption. Short `main` works in Andrew's probe, but full `refs/heads/main` does not;
short-name namespace ambiguity prevents a safe token-free branch fast path with the
currently documented API. See [repair evidence and release note](branch-resolution-repair.md).
This restores one token/discovery/revoke attempt for unpinned default/named-branch
navigation, not pinned navigation. No extra discovery occurs on error or pinned history.

The full branch list remains on demand through **Branches** / **Browse all branches**.
The history picker preserves its history destination and path through this list.
No mutable ref snapshot is cached. Missing established defaults never fall back to
another branch. Without an established default, native `lastPushAt: null` proves a
never-pushed empty repository; ambiguous metadata produces an initialization/recovery
notice with an explicit branch-list link, without silently discovering refs.
Git transport and creation/initialization retain their necessary token lifecycles.

## Authorization and storage boundary

Every operation first reads current primary-D1 visibility/readiness and initialization,
then acquires a disposable Artifacts handle and validates its exact name/remote.
Only a public repository receives a cache scope. Private owners always use native
object reads; anonymous/non-owner private requests fail before provider/cache access.
This applies even after the same repository was publicly warmed.

Keys include the `git-objects-v1` version, installation account/namespace, owner ID,
D1 repository ID, artifact name, freshly verified provider incarnation ID and exact
remote, full lowercase 40-character object hash, and object type/variant. Commit,
tree, inline blob and raw blob entries cannot collide. Cached metadata passes the
same structural validators as native data; inline blobs are admitted only after
size, byte-count, UTF-8 and NUL checks. Raw blob variants retain raw-download limits.
The verified native binding's immutable object-by-hash contract is trusted: the app
does not reconstruct Git commit/tree wire bytes to recompute SHA-1.

Writes are staged until a successful operation finishes. Publication additionally
rechecks anonymous public D1 identity/readiness/initialization and fresh provider
ID/exact remote. A visibility or mapping change during I/O suppresses publication.
These checks are optional: skipped near deadline, capped at one second or half the
remaining budget, and failures only lose cache admission. Scope finalization releases
staging on success, failure and interruption. No token, handle, authorization result,
repository summary, mutable ref, history aggregate, personalized page or HTTP response
is stored. There is no cache HTTP endpoint, persistent store or new paid service.

## Bounds and limitations

- Isolate-local LRU: at most 128 published entries and 8 MiB of accounted key/value bytes.
- Entry cap: 512 KiB **including the key**; larger valid objects remain uncached.
- TTL: five minutes since publication, not extended by cache hits. Expiry is lazy.
- Staging: at most 16 entries per operation and **1 MiB total across concurrent scopes**
  in the cache instance; admission skips when full. Published and staged budgets are
  separate (9 MiB combined accounted bytes), not a total JavaScript heap bound.
- Metadata is serialized/copied and blobs are immutable copies/slices. Runtime object
  overhead, transient serialization/decoding, responses and native binding allocations
  are additional. See [provider allocation acceptance](provider-allocation-acceptance.md).
- Isolates do not share entries. Cold starts, eviction and Worker replacement lose them;
  warm-hit rates and billed production savings have not been measured here.
- History page aggregates remain fresh native log calls. Rendering/parsing is not cached.
- Formerly public bytes can remain in bounded memory until eviction/expiry, but fresh
  authorization prevents serving them while private. Authorization is an operation
  snapshot, not a distributed lock across D1 and Artifacts. Publication rechecks narrow
  concurrent-change races; they do not make those systems transactional.
- An immutable object removed from provider storage may remain usable for its TTL in
  the same still-public repository; repository deletion/incarnation changes fail or
  isolate lookup before reuse. Fresh branch resolution never uses a cached head.

## Reproducible local evidence

`tests/object-cache.test.ts` covers identity/type/variant separation, copies, TTL,
LRU and byte limits, shared concurrent staging, and safe cache errors.
`tests/database/repository-reads.test.ts` uses real temporary local D1 and a counted
native binding double, including warm public-to-private transitions, non-owner denial,
missing mappings, D1/provider/installation identity changes, mid-I/O publication races,
invalid objects, publication failure/deadlines, large objects and fresh pushes/deletions.

For a small public root with one README, measured binding calls per coordinator operation:

| Operation | get | info | log | readCommit | readTree | readBlob | tokens / ref HTTP / revoke |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| Cold pinned browse | 1 | 2 | 0 | 1 | 1 | 1 | 0 / 0 / 0 |
| Warm pinned browse | 1 | 1 | 0 | 0 | 0 | 0 | 0 / 0 / 0 |
| Cold default/branch browse | 1 | 2 | 0 | 1 | 1 | 1 | 1 / 1 / 1 |
| Warm default/branch browse | 1 | 1 | 0 | 0 | 0 | 0 | 1 / 1 / 1 |
| Push to new commit, unchanged tree/blob | 1 | 2 | 0 | 1 | 0 | 0 | 1 / 1 / 1 |
| Warm pinned history | 1 | 1 | 1 | 0 | 0 | 0 | 0 / 0 / 0 |
| Explicit Branches | 1 | 1 | 0 | 0 | 0 | 0 | 1 / 1 / 1 |
| Private owner pinned browse, repeated | 1 | 1 | 0 | 1 | 1 | 1 | 0 / 0 / 0 |

Cold publication adds one provider info and two D1 reads; warm hits still authorize
and verify mapping. Unpinned branch browse retains one scoped token creation, ref HTTP
request and revoke attempt for exact namespace resolution. Warm pinned browse eliminates all
three immutable reads in this fixture; warm default browse retains fresh resolution.
Counts describe local controlled fixtures, not hosted provider telemetry. Branch/default
history renders resolution plus a separate pinned history operation, so its page totals
differ from a single coordinator operation.

Deployment remains an operator action. Preserve both-domain release configuration in
[release handoff](release-handoff.md); do not deploy the base empty `routes` directly.

### Built-Worker HTTP and UI check

After `npm run build:worker`, run:

```sh
npx tsx tests/http/check-object-cache.ts
```

This self-contained check creates a temporary local D1 database and loopback HTTPS
Worker using `tests/http/fixtures/object-cache-worker.ts`, seeds only disposable
accounts/sessions, and removes its process/state in `finally`. Native calls are
counted independently in local test-only tables; refs and provider identity are
changed through local SQLite, not HTTP control endpoints. Outbound provider traffic
is denied except the synthetic scoped branch advertisement. Never deploy this fixture.

The built-Worker run confirmed cold/warm root, nested file, raw, commit and history
counts, no-store responses, new provider-incarnation isolation, fresh pushes/deletions,
token-free ambiguous/never-pushed states, and public-to-private transitions. Warm root,
pinned file, raw and commit requests used only one `get` and one `info`; warm pinned history
also used one native history log. Private owners performed native reads on each request;
anonymous/non-owner private requests made zero provider calls. Explicit Branches used
one token, advertisement and revoke attempt; default/named-branch resolution now does
the same rather than a native short-name lookup. Keyboard branch-picker navigation preserved
history/path with JavaScript disabled at 994px and 320px. A narrowly scoped hash-wrapping
rule keeps the full history revision visible without mobile horizontal overflow.

The PR31 Clone matrix (994/390/320px, JS on/off and touch), spacing/breadcrumb
matrices, crawler/robots/host and no-prefetch checks, and native strict-Origin form
checks also passed locally. Unit/integration coverage includes native Git smart-HTTP
and receive-pack regressions. These are local results, not hosted OTP or production
allocation measurements; the independent read-only security review found no remaining
security blockers after its fixes were applied.
