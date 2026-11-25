---

name: simplerepos
description: Use SimpleRepos to create repositories and clone, fetch, or push Git over HTTPS; distinguish browser sign-in from application-token authentication and recover safely from uncertain pushes.
---

# SimpleRepos

> Simple Git repository hosting for code, branches, commits, and READMEs. Use this guidance when working with SimpleRepos repositories, browser accounts, or Git HTTPS credentials.

The canonical origin is https://simplerepos.melbourneandrew.com. This is public, installation-wide guidance, not tenant data, a repository listing, an authentication grant, or publication of the SimpleRepos application source. Repository visibility and owner authorization still apply. Never put tokens, cookies, email addresses, private repository names, or private file contents into public guidance.

Browser sign-in uses Cloudflare Access email One-time PIN (OTP) at the login flow; it is not a Git password. Complete account setup and choose a username before creating repositories. In Account, issue an application token for Git HTTPS. Tokens expire after 30 days and may be revoked sooner. They grant owner-wide access, including reading private repositories and writing owned repositories; they are not scoped to a single repository. Treat them as secrets and revoke compromised tokens. Browser sessions, Access assertions, and OTP codes do not authenticate Git.

Use ordinary Git over HTTPS. Replace OWNER and REPOSITORY below with the actual owner username and repository name. Copy the repository's clone URL; never embed a token in a remote URL, script, log, or committed file. When Git prompts for HTTP Basic credentials, supply your SimpleRepos username and application token as the password. Use a trusted Git credential manager rather than a plaintext credential file.

```sh
git clone https://simplerepos.melbourneandrew.com/OWNER/REPOSITORY.git
cd REPOSITORY
git fetch origin
git push origin HEAD
```

Create an empty repository in New repository first; for an existing local repository, set its origin to the same token-free HTTPS URL and push the intended branch. Inspect the current remotes before changing them. Public repositories allow anonymous clone/fetch. Any supplied invalid, expired, or revoked credential is rejected, even for a public read; correct or remove stale credentials in your credential manager rather than expecting anonymous fallback. Private reads and all writes require valid owner credentials. Non-owners cannot write public repositories.

Pushes have a 10 MiB transmitted request limit and a 60-second whole-exchange deadline. Account and repository creation also have installation quotas: respect the displayed limits and do not assume unlimited capacity. A disconnected or timed-out push can have committed refs even if acknowledgement was lost. Never blindly replay a push or assume rollback. Inspect remote refs with `git ls-remote origin`, fetch, compare local and remote commits, and only then decide what action is safe. If inspection or writes remain unavailable, stop and seek operator help; do not force-push to guess at recovery.

Live browser/account integration and hosted verification are separate release gates. This guidance describes the intended service and implemented backend contracts; its availability alone does not prove that sign-in, token issuance, repository creation, or the deployed Git host is ready. Do not substitute preview/sample identities for real authentication.

To install this standalone Agent Skill, choose the skill directory supported by your agent, create its `simplerepos` subdirectory, and save the public document as `simplerepos/SKILL.md`. For example, from that skill directory:

```sh
mkdir -p simplerepos
curl --fail --silent --show-error https://simplerepos.melbourneandrew.com/SKILL.md -o simplerepos/SKILL.md
```

Review the downloaded text before enabling it and follow your agent's skill-discovery instructions. This installs guidance only, not a Git credential or the private application source. `/llms.txt`, `/skill.md`, and `/SKILL.md` return the same UTF-8 Markdown bytes; the capitalized path is a direct alias, not a redirect. Required Skill frontmatter precedes the H1, deliberately favoring identical documents over strict llms.txt H1-first ordering.

## Service links

- [SimpleRepos home](https://simplerepos.melbourneandrew.com/): Browse repositories permitted by your access.
- [Sign in](https://simplerepos.melbourneandrew.com/login): Start browser email OTP sign-in, not Git authentication.
- [New repository](https://simplerepos.melbourneandrew.com/new): Create a repository after account setup, subject to quotas.
- [Account](https://simplerepos.melbourneandrew.com/account): Manage your account and Git application token when live integration is enabled.
- [About](https://simplerepos.melbourneandrew.com/about): Service information and limits when live integration is enabled.
- [Agent guidance](https://simplerepos.melbourneandrew.com/llms.txt): The same public document for website discovery.
- [Installable Skill](https://simplerepos.melbourneandrew.com/SKILL.md): Save as simplerepos/SKILL.md in your agent's skill directory.

## Optional

- [Git documentation](https://git-scm.com/docs): Standard clone, fetch, push, remote, and credential-manager behavior.
- [Agent Skills specification](https://agentskills.io/specification): Skill directory, name, description, and frontmatter rules.
- [llms.txt v2 proposal](https://llmstxt.org/): Website guidance conventions; this document retains Skill frontmatter for byte equality.
