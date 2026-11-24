# Git wire boundary (partial transport milestone)

`push-protocol.ts` parses a bounded receive-pack command prefix and complete v1/v2 reports. `PushCommandReader` uses a fixed 1 MiB buffer and incremental framing scan, avoiding repeated full-prefix parsing or an unbounded array of tiny chunks. It returns the original prefix and all post-flush bytes unchanged; push options and PACK bytes belong to the subsequent transport stream. The transport must independently count all transmitted request bytes against 10 MiB and enforce its 60-second deadline; that integration is not implemented by this parser.

Reports are bounded to 1 MiB. Every requested command needs a complete outcome. V2 options may describe actual rewritten references and OIDs; duplicate/contradictory/missing results fail closed. In receive-pack sideband, channel **1** carries the nested report, channel 2 is progress, and channel 3 is fatal error—not a success/status channel. Incomplete/fatal responses do not prove rollback. HTTP 200 is not evidence of accepted refs. Signed push certificates are explicitly unsupported rather than misparsed as command lists.

Primary references inspected against the installed Git 2.39.5:
- [Wire grammar](https://github.com/git/git/blob/v2.39.5/Documentation/gitprotocol-pack.txt)
- [Capabilities](https://github.com/git/git/blob/v2.39.5/Documentation/gitprotocol-capabilities.txt)
- [Actual report/report_v2 encoding](https://github.com/git/git/blob/v2.39.5/builtin/receive-pack.c)
- [Smart HTTP client compression](https://github.com/git/git/blob/v2.39.5/remote-curl.c)

Real `git receive-pack --stateless-rpc` fixtures exercise accepted and partially rejected v2 sideband outcomes. Fixture author/committer identity is scoped to the subprocess environment; no user/global Git settings change.

Transport integration must handle upload-pack request gzip (Git's client enables it and may compress bodies over 1,024 bytes). Do not rely on research summaries claiming Git requests are never compressed. Workers' [fetch compression behavior](https://developers.cloudflare.com/workers/runtime-apis/fetch/#how-the-accept-encoding-header-is-handled) and [Response encodeBody](https://developers.cloudflare.com/workers/runtime-apis/response/) distinguish untouched compressed passthrough from processed streams. Request identity encoding for inspected responses and verify actual deployed-runtime behavior; do not infer that an aborted fetch stopped or rolled back an upstream push.
