import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AGENT_PROMPT, AgentPrompt } from "../src/modules/account/agent-prompt";
import {
  CredentialTable,
  shortCredentialIds,
  utcCredentialDate,
} from "../src/modules/account/credential-table";

test("short credential IDs remain distinguishable and exact IDs remain accessible", () => {
  const ids = [
    "aaaaaaaa-1111-4000-8000-11111111ffff",
    "aaaaaaaa-2222-4000-8000-11111111ffff",
    "short",
  ];
  const short = shortCredentialIds(ids);
  assert.equal(new Set(short.values()).size, ids.length);
  assert.equal(short.get("short"), "short");
  const now = Date.UTC(2026, 11, 1);
  const credentials = ids.map((id, i) => ({
    id,
    name: "Git credential",
    createdAt: "2026-11-30 23:59:59",
    expiresAt: now + 1000,
    revokedAt: i === 2 ? now : null,
  }));
  const html = renderToStaticMarkup(
    createElement(CredentialTable, { credentials, now, revokeAction: async () => {} }),
  );
  assert.match(html, /<table/);
  assert.match(html, /<caption/);
  assert.doesNotMatch(html, /<details class="credential-id"/);
  assert.match(html, /<noscript><code class="credential-full-id">/);
  assert.match(html, /Issued: 2026-11-30 23:59:59.000 UTC/);
  assert.match(html, /<time dateTime="2026-11-30T23:59:59.000Z">2026-11-30<\/time>/);
  assert.equal((html.match(/scope="row"/g) ?? []).length, 3);
  for (const id of ids) {
    assert.ok(html.includes(`Credential ${id}`));
    assert.ok(html.includes(`>${id}</code>`));
    assert.ok(html.includes(`aria-label="Copy credential ID ${id}"`));
  }
  assert.equal((html.match(/>Revoke<\/button>/g) ?? []).length, 2);
  assert.match(html, /Revoked/);
  assert.match(html, /2026-11-30T23:59:59.000Z/);
});
test("status and revoke eligibility share one clock, including exact expiry boundary", () => {
  const now = 10000;
  const credentials = [
    { id: "active", expiresAt: 10001, revokedAt: null },
    { id: "expired", expiresAt: 10000, revokedAt: null },
    { id: "revoked", expiresAt: 20000, revokedAt: 9000 },
  ].map((c) => ({ ...c, name: "Git credential", createdAt: "2026-11-30 23:59:59" }));
  const html = renderToStaticMarkup(
    createElement(CredentialTable, { credentials, now, revokeAction: async () => {} }),
  );
  for (const status of ["Active", "Expired", "Revoked"])
    assert.match(html, new RegExp(`>${status}</span>`));
  assert.equal((html.match(/name="credentialId"/g) ?? []).length, 1);
  assert.match(html, /name="credentialId" value="active"/);
});
test("stored UTC dates and exact expiry milliseconds are not localized or rounded", () => {
  assert.equal(utcCredentialDate("2026-11-30 23:59:59"), "2026-11-30T23:59:59.000Z");
  assert.equal(utcCredentialDate(Date.UTC(2026, 11, 1, 1, 2, 3, 456)), "2026-12-01T01:02:03.456Z");
  assert.equal(utcCredentialDate("2026-12-01T01:00:00+01:00"), "2026-12-01T00:00:00.000Z");
  for (const value of ["invalid", "2026-12-01T01:00:00", "2026-02-30 00:00:00", Infinity])
    assert.equal(utcCredentialDate(value), undefined);
});
test("agent prompt is fixed public guidance with an always selectable SSR fallback", () => {
  assert.equal(AGENT_PROMPT, "Follow https://simplrepos.com/skill.md to connect to Simple Repos.");
  const html = renderToStaticMarkup(createElement(AgentPrompt));
  assert.ok(html.includes(AGENT_PROMPT));
  assert.match(html, /Copy agent prompt/);
  assert.doesNotMatch(html, /<textarea|<input/);
  assert.match(html, /class="agent-prompt-text"/);
  assert.match(html, /role="status"/);
  assert.doesNotMatch(AGENT_PROMPT, /sr_|username|password|token/i);
});
