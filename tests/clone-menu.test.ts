import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Clone } from "../src/modules/repositories/components/clone-menu";

for (const visibility of ["public", "private"] as const) {
  test(`Clone SSR keeps the full selectable remote and ${visibility} guidance without JS`, () => {
    const remote = `https://simplrepos.com/${"a".repeat(39)}/${"r".repeat(100)}.git`;
    const html = renderToStaticMarkup(createElement(Clone, { remote, visibility }));
    assert.match(html, /<details class="clone-picker"/);
    assert.match(html, /Clone with HTTPS/);
    assert.match(html, /aria-label="HTTPS clone URL"[^>]*readOnly=""/);
    assert.ok(html.includes(`value="${remote}"`));
    assert.match(html, /aria-label="Copy HTTPS clone URL"[^>]*disabled=""/);
    assert.match(html, /role="status"/);
    assert.match(html, /href="\/about#git-https"/);
    assert.ok(
      html.includes(
        visibility === "public"
          ? "Public cloning needs no login"
          : "Private cloning and pushing require an owner Git credential",
      ),
    );
    assert.doesNotMatch(html, /textarea|\?rev=/);
  });
}
