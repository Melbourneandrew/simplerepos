# Prose and bounded repository diagrams

About uses the shared `.prose` typography and a static, accessible architecture SVG.
No diagram runtime is shipped for About. Repository README and `.md`/`.markdown`
file previews reuse `react-markdown` and `remark-gfm`; normal authorized read paths,
revision-pinned relative links, omitted images, skipped HTML, and safe URLs remain
unchanged. File previews retain a native **Source** disclosure and the original
**Raw** download. Diagram disclosures show the original fence, not normalized input.

## Supported subset and fallback

Only actual `mermaid` code fences from the existing Markdown AST are considered.
Plain documents do not load the diagram renderer. A server-only dynamic import
renders admitted `flowchart`/`graph` diagrams in TD/TB/LR/RL/BT directions, with plain
nodes, rectangle/rounded/diamond labels, common connectors, edge labels, chains,
and cycles. Compact edges and optional pipe spacing are normalized before layout.
Parsed IDs, labels, shapes and edge endpoints are checked against admission facts;
the output must retain every connector. Generated SVG is never inserted as HTML.

Invalid, unsupported, over-budget or failed diagrams stay escaped fenced code.
In particular: class/state/sequence diagrams, directives, styles, links, subgraphs,
parallel edges, self-edges and quoted labels containing their closing shape delimiter
remain source. The pinned renderer cannot reliably preserve these constructs;
rendering a misleading diagram is worse than showing its original code.

No repository name, owner, path or contents are special-cased in application code.

## Work and output bounds

Markdown is parsed once with the existing parser, up to the existing 512 KiB text
preview ceiling. Above that ceiling the component returns escaped source. Diagram
admission operates on code nodes, never by repeatedly scanning the document.

| Bound | Per diagram | Per document |
| --- | ---: | ---: |
| Mermaid attempts (including unsupported fences) | — | 8 |
| UTF-8 source | 4 KiB | 16 KiB |
| Non-comment statements | 48 | bounded by attempts/source |
| Nodes | 24 | 64 |
| Edges | 36 | 96 |
| Accepted UTF-8 SVG | 64 KiB | 128 KiB |
| SVG dimensions | 2,400 × 2,400 | — |
| SVG elements / depth | 1,024 / 16 | bounded by attempts/output |

These are structural/work and accepted-output limits, **not a promise of a
preemptive wall-clock timeout**. Synchronous layout cannot be cancelled by racing
it against a timer. Input and graph limits apply before layout; output is checked
after generation, and exhausted budgets prevent further eligible work. No shared
content cache, diagram logging, or remote render service is used.

A strict XML parser reconstructs allowlisted React SVG elements/attributes. It
rejects active elements, external references, event handlers, DTDs, processing
instructions, unknown entities and unsupported SVG. All renderer styles and font
imports are discarded, fixed site colors are substituted, and local marker IDs
are namespaced per document/diagram. Wide diagrams, code and tables scroll inside
the prose container instead of widening the page; diagram scrolling is keyboard
focusable.

## Renderer choice and measured cost

`beautiful-mermaid@0.1.3` is pinned deliberately: its Dagre layout avoids the
current 1.1.3 ELK adapter's temporary global timer/self changes. The older parser
has known compatibility gaps, which admission and semantic checks above cover.
Do not update it without rerunning these regressions and rechecking SVG output.

Inspected published JavaScript files, before application tree-shaking (not npm
unpacked-package sizes and not complete application download sizes):

| Candidate | Renderer + layout files | Gzip |
| --- | ---: | ---: |
| Beautiful Mermaid 1.1.3 + ELK 0.11.0 | 1,963,033 bytes | approximately 543 KB |
| Beautiful Mermaid 0.1.3 + Dagre 1.1.8 | 306,488 bytes | approximately 71 KB |

The current full Mermaid package has a much larger dependency surface (DOM
sanitization, multiple layout engines and diagram types) unnecessary for this
bounded subset. Browser-side rendering would add a renderer download/runtime;
server-only rendering adds **zero diagram client JavaScript** and works without JS.

On the baseline main build, JS chunks totaled 600,004 bytes and the compiled
OpenNext server handler was 5,279,249 bytes. The integrated client JS remains
600,004 bytes. The final compiled server handler is 5,420,900 bytes: an increase
of 141,651 bytes (about 2.7%). Production Wrangler dry-run packaging is 8,286.47 KiB,
or 1,792.04 KiB gzip, for the entire Worker (not a measured baseline delta).
The cost is server code plus SVG response bytes, not client layout/hydration work.

## Realism and verification

Read-only public fixture provided by Andrew:
`melbourneandrew/agentforum`, revision
`ba91248557b25ba985a0c481b3598b92856c6404`,
`.repos/effect/packages/effect/SCHEMA.md`:

- 238,799 bytes;
- SHA-256 `6d8b920e8a142d16f5995188abd9cdc08d9e4ed7d3702fb08a49214862132055`;
- the labelled, cyclic flowchart renders; the class diagram and typed-label
  flowchart with embedded closing brackets fall back intact.

`tests/markdown-diagrams.test.ts` covers large GFM documents through both normal
rendering components, safe links, invalid syntax, budgets, SVG attacks, semantic
preservation and fallbacks. Its Node-only module hook replaces Next's server-only
sentinel for streamed HTML tests, never the renderer or production code.

`tests/http/check-prose-diagrams.ts` exercises the **built OpenNext Worker** at
976×954, 390×844 and 320×640 with JS disabled, checking About spacing and SVG,
normal repository README/file pages, diagram focus, fallback code, no page
horizontal overflow, no external browser requests, Source and the actual Raw
download's byte count and hash.

For this browser test only, use `tests/http/fixtures/markdown-worker.ts` as a local
Wrangler entry point. It wraps the unmodified application, supplies a local
Artifacts double and denies outbound fetches except a synthetic Git advertisement.
**Never deploy this test entry point.** Production Wrangler configuration never
imports it. No auth bypass or test route is added to the application.

Local setup after `npm run build:worker`:

1. Put the public fixture bytes at `.open-next/assets/__markdown-fixture.md`.
2. Copy Wrangler configuration to a temporary file; set absolute `main` to the
   fixture Worker, absolute assets and migration paths, remove the real Artifacts
   binding, and use a distinct local Worker name. Keep production config unchanged.
3. Create a fresh `/tmp/simplerepos-local-*` persistence directory and apply D1
   migrations with `--local --persist-to`. Seed only a local `docs-fixture` user
   and public `docs` repository with artifact name `local-docs`, ready status,
   and default branch `main`.
4. Run `wrangler dev --local --ip 127.0.0.1 --port 8799 --local-protocol https`
   with that temporary config and persistence directory, then run
   `npx tsx tests/http/check-prose-diagrams.ts 8799`.
5. Remove the generated fixture asset and only this test's local rows/state when
   finished. Do not clean up any hosted account or repository.

Rendering verification is Chromium coverage, not a full cross-browser or
screen-reader audit. No deployment is part of this change.
