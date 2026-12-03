import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";

test("Account links to the readable About Git HTTPS guide without replacing the actual username", () => {
  const account = readFileSync("src/app/account/page.tsx", "utf8");
  assert.match(account, /<code>\{context.viewer.username\}<\/code>/);
  assert.match(account, /href="\/about#git-https"/);
  assert.ok(
    account.indexOf("<AgentPrompt />") < account.indexOf('aria-labelledby="git-credentials"'),
  );
});
test("About explains safe token use and has exact attributed external destinations", () => {
  const about = readFileSync("src/app/about/page.tsx", "utf8");
  for (const text of [
    'id="git-https"',
    "password",
    "all repositories you own",
    "UUID",
    "trusted OS-backed",
    "logs",
    "agent prompts",
    "revoke",
    "replacement",
    "30 days",
    "Browser sign-out",
    "Built by Andrew Melbourne",
  ])
    assert.ok(about.includes(text), text);
  for (const url of [
    "https://x.com/melbourneandrew",
    "https://www.linkedin.com/in/melbourneandrew",
    "https://github.com/Melbourneandrew/simplerepos",
  ])
    assert.ok(about.includes(`href="${url}"`));
  assert.match(about, /aria-label="Andrew Melbourne links"/);
});
