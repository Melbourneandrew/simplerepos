import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { createElement } from "react";
import { renderToReadableStream, renderToStaticMarkup } from "react-dom/server";
import {
  admitDiagram,
  newDiagramBudget,
} from "../src/modules/repositories/components/diagram-budget";
import { Content } from "../src/modules/repositories/components/repository-views";
import { SafeMarkdown } from "../src/modules/repositories/components/safe-markdown";
import {
  renderAdmittedDiagram,
  safeDiagramSvg,
} from "../src/modules/repositories/server/diagram-core";

// Node HTML tests run outside Next's RSC bundler. Replace only its server-only
// sentinel, not the renderer. Production retains the real server-only boundary.
registerHooks({
  resolve(specifier, context, next) {
    return specifier === "server-only"
      ? { url: "data:text/javascript,export{}", shortCircuit: true }
      : next(specifier, context);
  },
});
const flow =
  'flowchart TD\nA[Schema] -->|Schema.toRepresentation| B["live Document"]\nB -->|"revive + validate"| A';
const fence = (code: string) => `\n\n\`\`\`mermaid\n${code}\n\`\`\`\n\n`;
const props = { base: "/alice/docs", revision: "a".repeat(40) };
async function markup(element: Parameters<typeof renderToReadableStream>[0]) {
  const stream = await renderToReadableStream(element);
  await stream.allReady;
  return new Response(stream).text();
}
test("bounded real flowcharts preserve edge labels and cycles without external SVG/CSS", async () => {
  const budget = newDiagramBudget(),
    source = admitDiagram(flow, budget);
  assert.ok(source);
  const svg = await renderAdmittedDiagram(source, budget, "md-test-1");
  assert.ok(svg);
  const html = renderToStaticMarkup(svg);
  assert.match(html, /Schema.toRepresentation/);
  assert.match(html, /revive \+ validate/);
  assert.match(html, /role="img"/);
  assert.match(html, /md-test-1-arrowhead/);
  assert.doesNotMatch(html, /<style|@import|googleapis|<script|foreignObject|href=/i);
});
test("simple sequence diagrams render without control blocks", async () => {
  const b = newDiagramBudget();
  const code = admitDiagram(
    "sequenceDiagram\nparticipant A as Browser\nparticipant B as Worker\nA->>B: Read repository\nB-->>A: Source",
    b,
  );
  assert.ok(code);
  assert.ok(await renderAdmittedDiagram(code, b, "md-sequence"));
});
test("unsupported/invalid syntax and directives never reach layout", () => {
  for (const code of [
    "classDiagram\nclass A",
    'flowchart TD\nclick A "https://example.com"',
    "flowchart TD\nA-->B\nstyle A fill:red",
    "%%{init:{}}%%\nflowchart TD\nA-->B",
    "flowchart TD\nA[<img src=x>]",
    "flowchart TD\nA -->",
    "flowchart TD\nsubgraph X\nA-->B\nend",
    "sequenceDiagram\nloop Forever\nA->>B:hello\nend",
  ])
    assert.equal(admitDiagram(code, newDiagramBudget()), undefined, code);
  assert.equal(admitDiagram(`flowchart TD\n${"A".repeat(4096)}`, newDiagramBudget()), undefined);
});
test("per-document budgets cap attempts, cumulative graph structure and SVG work", async () => {
  const b = newDiagramBudget();
  for (let i = 0; i < 8; i++) assert.ok(admitDiagram(flow, b));
  assert.equal(admitDiagram(flow, b), undefined);
  const many = `flowchart TD\n${Array.from({ length: 25 }, (_, i) => `A${i}-->A${i + 1}`).join("\n")}`;
  const b2 = newDiagramBudget(),
    admitted = admitDiagram(many, b2);
  assert.ok(admitted);
  assert.equal(await renderAdmittedDiagram(admitted, b2, "md-large"), undefined);
  const b3 = { ...newDiagramBudget(), nodes: 64 };
  assert.equal(await renderAdmittedDiagram(flow, b3, "md-total"), undefined);
});
test("SVG reconstruction rejects active content, remote references, entities and invalid output", () => {
  const wrap = (inner: string) => `<svg viewBox="0 0 100 100">${inner}</svg>`;
  for (const svg of [
    wrap("<script>alert(1)</script>"),
    wrap("<foreignObject/>"),
    wrap('<image href="https://tracker.invalid"/>'),
    wrap('<text onclick="x">Hi</text>'),
    wrap('<path marker-end="url(https://tracker.invalid)"/>'),
    wrap('<path fill="url(https://tracker.invalid)"/>'),
    wrap('<use href="#x"/>'),
    wrap("<animate/>"),
    wrap('<svg viewBox="0 0 1 1"/>'),
    wrap("<text>&evil;</text>"),
    `<!DOCTYPE svg [<!ENTITY evil "x">]>${wrap("<text>&evil;</text>")}`,
    '<svg viewBox="0 0 90000 10"/>',
    wrap('<path marker-end="url(#missing)"/>'),
  ])
    assert.throws(() => safeDiagramSvg(svg, "md-safe"), svg);
  const safe = renderToStaticMarkup(
    safeDiagramSvg(
      wrap(
        '<style>@import url(https://tracker.invalid);</style><text style="background:url(https://tracker.invalid)">&lt;script&gt;</text>',
      ),
      "md-safe",
    ),
  );
  assert.match(safe, /&lt;script&gt;/);
  assert.doesNotMatch(safe, /tracker|<style|<script/);
});
test("GFM parses once through normal README/file components; large docs and unsupported fences remain readable", async () => {
  const text =
    "# Long document\n\n" +
    "Ordinary documentation with **emphasis**.\n\n".repeat(5800) +
    fence(flow) +
    fence("classDiagram\nclass ASTNode") +
    "\n[Sibling](other.md)\n\n| A | B |\n| - | - |\n| 1 | 2 |\n";
  assert.ok(Buffer.byteLength(text) > 230000);
  const readme = await markup(createElement(SafeMarkdown, { ...props, text }));
  assert.equal((readme.match(/class="mermaid-diagram"/g) ?? []).length, 1);
  assert.match(readme, /classDiagram/);
  assert.match(readme, /<table>/);
  const file = await markup(
    createElement(Content, {
      ...props,
      path: ["docs", "SCHEMA.md"],
      retry: props.base,
      content: { kind: "file", name: "SCHEMA.md", hash: props.revision, executable: false, text },
    }),
  );
  assert.match(file, /aria-label="Markdown preview"/);
  assert.match(file, />Source<\/summary>/);
  assert.match(file, /raw\?rev=a+&amp;path=docs&amp;path=SCHEMA.md/);
  assert.match(file, /\/tree\/docs\/other.md\?rev=a+/);
  assert.equal((file.match(/class="mermaid-diagram"/g) ?? []).length, 1);
});
test("ordinary Markdown does not render diagrams; excess fences fall back with unique marker IDs", async () => {
  const plain = await markup(
    createElement(SafeMarkdown, {
      ...props,
      text: "```js\nflowchart TD\nA-->B\n```\n\n<script>alert(1)</script>",
    }),
  );
  assert.doesNotMatch(plain, /<svg|<script/);
  const many = await markup(
    createElement(SafeMarkdown, { ...props, text: fence("flowchart TD\nA-->B").repeat(12) }),
  );
  assert.equal((many.match(/class="mermaid-diagram"/g) ?? []).length, 8);
  const ids = [...many.matchAll(/id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.equal((many.match(/class="language-mermaid"/g) ?? []).length, 4);
});

test("normalization preserves compact/spaced edges and rejects diagrams the renderer corrupts", async () => {
  for (const input of [
    "flowchart TD\nA-->B",
    "flowchart TD\nA --> |label| B",
    'flowchart TD\nA -->|"label"| B',
  ]) {
    const budget = newDiagramBudget(),
      source = admitDiagram(input, budget);
    assert.ok(source);
    const svg = await renderAdmittedDiagram(source, budget, "md-normalized");
    assert.ok(svg);
    const html = renderToStaticMarkup(svg);
    assert.match(html, />A<\/text>/);
    assert.match(html, />B<\/text>/);
    assert.equal((html.match(/<polyline /g) ?? []).length, 1);
    if (input.includes("label")) assert.match(html, />label<\/text>/);
  }
  for (const input of [
    "flowchart TD\nA -->|yes| B\nA -->|no| B",
    'flowchart TD\nA["Schema[T]"] --> B',
    "flowchart TD\nA-->A",
  ])
    assert.equal(admitDiagram(input, newDiagramBudget()), undefined);
});
test("reserved sequence actor prefixes retain every actor and message", async () => {
  const budget = newDiagramBudget(),
    source = admitDiagram("sequenceDiagram\nloopback->>B: test\nB->>C: ok", budget);
  assert.ok(source);
  const svg = await renderAdmittedDiagram(source, budget, "md-prefix");
  assert.ok(svg);
  const html = renderToStaticMarkup(svg);
  for (const value of ["loopback", "B", "C", "test", "ok"])
    assert.match(html, new RegExp(`>${value}</text>`));
});
test("exhausted document output budget skips work and UTF-8 output is bounded", async () => {
  const budget = { ...newDiagramBudget(), output: 131072 };
  assert.equal(await renderAdmittedDiagram(flow, budget, "md-full"), undefined);
  assert.equal(budget.nodes, 0);
  assert.equal(budget.output, 131072);
  assert.throws(() =>
    safeDiagramSvg(
      `<svg viewBox="0 0 100 100"><text>${"界".repeat(22000)}</text></svg>`,
      "md-bytes",
    ),
  );
});
