# Branch resolution repair — release candidate

Release date: pending operator verification and deployment.

## Fixes

* Repository browser: Fixed a compatibility issue that incorrectly reported an existing default branch as missing. Default and named-branch views now select the exact branch, including names that collide with a tag or commit hash. A provider failure remains a retryable failure rather than being reported as a deleted branch.
* Pinned browsing: Commit-pinned code, files, downloads and history retain token-free reads and bounded public-only object reuse. Private repositories retain fresh authorization and bypass the shared object cache.

## Operator evidence and scope

Andrew reported that production smoke for merged PR31
`a5a11642ea6f54ba697d30b5b30629399709d1c0` failed on the nonempty public
`/andrew8090/software-factory-plugin` and that he immediately rolled deployment back
to PR30. Pinned revision browsing worked, and `git ls-remote` confirmed HEAD
`d552bb3e627046abf7c8c27d329a5a7b41807dcf`.

Andrew then tested the real public repository with a Wrangler remote binding:

| Native `log({ref, limit: 1})` input | Andrew-observed result |
| --- | --- |
| `main` | `d552bb3e627046abf7c8c27d329a5a7b41807dcf` |
| Full commit hash above | Same commit |
| `refs/heads/main` | `[]` |
| `HEAD` | `[]` |
| Nonexistent short name | `[]` |

This is **Andrew-verified remote evidence**, not an agent-run production probe. The
local fixtures now encode those selector shapes instead of assuming fully-qualified
native ref support. Adversarial tag/hash precedence in tests is explicitly a safety
scenario, not a claim about unprobed provider precedence.

The [official binding documentation](https://developers.cloudflare.com/artifacts/api/workers-binding/#logopts)
and installed generated API describe `ref` as branch, tag or commit hash and show
short `main`, but give no branch-only selector or namespace precedence guarantee.
Even branch-first lookup could resolve a surviving tag after its namesake branch is
deleted. A hash-shaped branch could also be interpreted as an object hash. Therefore
we cannot safely keep ordinary `main` token-free with the current contract alone.
The repair uses the existing exact discovery fallback for branch-based views rather
than guessing from either a short-name success or a fully-qualified empty result.

## Cost and release boundary

Unpinned default/named-branch views perform **one** scoped read-token creation,
validated advertisement and revoke attempt per resolution. Pinned views perform
**zero** discovery/token operations. No retry loop, duplicate discovery on error,
mutable-ref cache or new service is added. Public immutable caching, primary-D1
visibility/initialization checks and exact provider mapping remain unchanged.

A missing branch is reported only after successful complete discovery confirms its
absence (invalid branch selectors remain invalid/missing without provider work).
Timeouts, HTTP failures and malformed/oversized advertisements propagate as failures.
Full-hash history still uses native `log` for history traversal, not branch selection.

Local regression tests cover observed native selector shapes, exact names, nested
branches, tag-only names, same-name tag collisions, hash-shaped names, fresh pushes
and deletions, failure/timeout recovery, pinned bypass, and private authorization.
See [cache evidence and counts](public-object-cache.md) for the reproduction command.

Andrew owns real Artifacts verification and deployment. This code/PR task does not
access production bindings, change Cloudflare configuration, deploy or alter hosted
data. Before deployment, verify default `main`, a pinned revision, a named branch,
missing branches and private owner/non-owner behavior against the real provider;
retain the both-domain configuration in [release handoff](release-handoff.md).
