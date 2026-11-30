import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DirectoryRow } from "../src/modules/repositories/components/directory-row";

const repository = {
  owner: "alice",
  name: "example",
  description: "Useful source",
  visibility: "public" as const,
  createdAt: "2026-11-30 23:59:00",
};
const render = (overrides: Partial<Parameters<typeof DirectoryRow>[0]["repository"]> = {}) =>
  renderToStaticMarkup(
    createElement(DirectoryRow, { repository: { ...repository, ...overrides } }),
  );

test("directory rows use real repository identity, visibility, description and creation date", () => {
  const html = render();
  assert.match(html, /class="repo-row-title" href="\/alice\/example">example<\/a>/);
  assert.match(html, /class="repo-row-visibility">Public<\/span>/);
  assert.match(html, /class="repo-row-description">Useful source<\/p>/);
  assert.match(html, /Owner <a href="\/alice">alice<\/a>/);
  assert.match(html, /Created <time dateTime="2026-11-30">Nov 30, 2026<\/time>/);
  assert.doesNotMatch(html, /Updated|language|star|graph|button/i);
  assert.match(render({ visibility: "private" }), />Private<\/span>/);
});
test("empty descriptions and invalid creation dates add no invented metadata", () => {
  for (const createdAt of ["", "unknown", "2026-02-30 00:00:00", "2026-13-01 00:00:00"]) {
    const html = render({ description: "", createdAt });
    assert.doesNotMatch(html, /repo-row-description|<time|Created/);
    assert.match(html, /Owner <a/);
  }
});
test("long names and descriptions remain complete escaped text", () => {
  const name = `long-${"a".repeat(95)}`;
  const html = render({ name, description: '<script>alert("x")</script>' });
  assert.match(html, new RegExp(`>${name}</a>`));
  assert.match(html, /&lt;script&gt;/);
  assert.doesNotMatch(html, /<script>|title=/);
});
