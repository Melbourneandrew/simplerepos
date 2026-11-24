# Durable default initialization

`makeInitialization` is called only after primary owner authorization. The HTTP adapter must persist `begin` before forwarding any receive-pack bytes, and use `report` only on the entire bounded provider report. Once established, the default is never replaced, including after deletion.

The existing D1 operation row serializes pushes while the default is absent. A complete validated report selects `main` if accepted as a creation, otherwise the ascending accepted creation; v2 actual rewritten refs are used. Definitive all-rejected or tag-only outcomes complete with a null default, allowing another initializer. A compact verified outcome plus report digest is persisted before the atomic default transition, permitting recovery after acknowledgement loss. The bounded command prefix is stored as canonical base64; no pack, credentials, or provider diagnostics are stored. Compact outcome storage avoids exceeding D1's row limit by storing two full 1 MiB wire transcripts.

Recovery never treats elapsed time, old ref values, partial matches, or HTTP 200 as failure/rollback. It may complete from a previously persisted verified outcome, or from all changed requested targets positively observed after a matching pre-push baseline for non-v2 commands. V2 can rewrite identities: without its complete report, original-target observations are insufficient and remain retryable/busy for operator investigation. No automatic replay occurs. A transport crash before any forwarding can also leave a conservative pending record; time alone cannot release it.

`parseAdvertisement` is the same complete, bounded parser used by browser discovery; its full actual-ref projection includes tags/notes but excludes HEAD and peeled aliases. There is no second ref index. Internal discovery requests identity-encoded v1 and rejects unexpected content encoding.

This helper does not itself implement HTTP streaming, authentication, or hosted provider safety.
