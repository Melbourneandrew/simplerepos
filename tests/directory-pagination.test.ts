import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DirectoryPagination } from "../src/modules/repositories/components/directory-pagination";

const render = (props: Parameters<typeof DirectoryPagination>[0]) =>
  renderToStaticMarkup(createElement(DirectoryPagination, props));
test("single-page directories have no pagination navigation", () => {
  assert.equal(render({}), "");
});
test("first page renders native Next and noninteractive disabled Previous with decorative chevrons", () => {
  const html = render({ nextHref: "/?q=Caf%C3%A9+%25&scope=mine&cursor=bound" });
  assert.match(html, /<nav class="directory-pagination" aria-label="Pagination">/);
  assert.match(html, /<span aria-disabled="true"><svg[^>]+aria-hidden="true"/);
  assert.match(
    html,
    /<a href="\/\?q=Caf%C3%A9\+%25&amp;scope=mine&amp;cursor=bound" aria-label="Next page" rel="next">Next<svg/,
  );
  assert.equal((html.match(/width="16" height="16"/g) ?? []).length, 2);
  assert.doesNotMatch(html, /tabindex|tabIndex|<button|First page/);
  assert.equal((html.match(/<a /g) ?? []).length, 1);
});
test("second page renders native Previous preserving owner and query, with disabled Next", () => {
  const html = render({ previousHref: "/alice?q=literal%26query" });
  assert.match(
    html,
    /<a href="\/alice\?q=literal%26query" aria-label="Previous page" rel="prev"><svg/,
  );
  assert.match(html, /<span aria-disabled="true">Next<svg/);
  assert.equal((html.match(/<a /g) ?? []).length, 1);
  assert.doesNotMatch(html, /cursor=|tabindex|tabIndex|<button/);
});
