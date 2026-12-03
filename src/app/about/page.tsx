import { ArchitectureDiagram } from "@/modules/layout/components/architecture-diagram";
import { Shell } from "@/modules/layout/shell";
export const metadata = { title: "About" };
export default function About() {
  return (
    <Shell active="about">
      <article className="about-page prose">
        <h1>About Simple Repos</h1>
        <p className="prose-lead">
          A small home for Git repositories, with{" "}
          <a href="https://developers.cloudflare.com/artifacts/">Cloudflare Artifacts</a> providing
          the Git storage. Browse source, branches, commits and READMEs. Public repositories are
          readable by anyone; private repositories and all writes belong only to their owner. No
          collaboration, source editor, or tenant CI.
        </p>
        <h2>Why</h2>
        <p>
          Sometimes a project just needs a Git remote. Push from the tools you already use, then
          share a public repository with a link anyone can browse or clone without an account.
        </p>
        <h2 id="system-design">System design</h2>
        <ArchitectureDiagram />
        <p>
          Cloudflare Access protects the sign-in callback with verified-email OTP. The application
          issues seven-day browser sessions. Public browsing and Git remain outside browser SSO.
        </p>
        <p>
          The Worker checks primary D1 permissions on every operation, validates the exact
          repository mapping, and uses short-lived scoped Artifacts credentials. Browser links pin
          immutable commits. Git credentials are shown once and expire after 30 days.
        </p>
        <h2>Limits and recovery</h2>
        <p>
          Pushes are limited to 10 MiB transmitted data and a 60-second exchange. A lost response
          does not prove rollback: inspect refs before retrying. Browsing allows 512 KiB text
          previews, 10 MiB raw downloads, 1,000 entries, 32 path segments and 2,048 path bytes, with
          64 provider calls within 15 seconds. History follows the first parent, 50 commits per
          page. All parents remain available on commit details.
        </p>
        <p>
          Admission quotas are 100 new accounts per installation per UTC hour; 10 repository
          reservations per account, 100 per installation and five new repositories per account per
          UTC hour; 10 active and 20 new Git credentials per account per UTC hour. Provider storage
          limits and billing are separate; application quotas are not spending caps.
        </p>
        <h2 id="git-https">Git over HTTPS</h2>
        <p>
          Copy a repository’s HTTPS clone URL without adding credentials. When Git asks for a
          username, use your Simple Repos username exactly as shown in Account. At Git’s password
          prompt, enter the one-time token issued in Account—not an email PIN or browser password.
        </p>
        <p>
          A token grants access across all repositories you own, including private reads and pushes;
          it is not restricted to one repository. Public repositories can be read anonymously. The
          credential ID is only a reference for managing a token: copying its UUID does not copy the
          secret and cannot authenticate Git.
        </p>
        <p>
          Store the token in a trusted OS-backed Git credential manager, such as one using macOS
          Keychain, Windows Credential Manager or Linux Secret Service. See Git’s{" "}
          <a href="https://git-scm.com/docs/gitcredentials">credential helper guide</a>. Never put
          tokens in remote URLs, scripts, logs, command history or agent prompts.
        </p>
        <p>
          The secret is shown only once. If lost or exposed, revoke it in Account and issue a
          replacement; update your credential manager with the replacement. Tokens expire after 30
          days unless revoked sooner. Browser sign-out ends the browser session, not Git token
          access. If Git rejects a token, replace or remove the stale credential-manager entry;
          invalid supplied credentials never fall back to anonymous access.
        </p>
        <h2>Agent guidance</h2>
        <p>
          <a href="/llms.txt">llms.txt</a>, <a href="/skill.md">skill.md</a> and{" "}
          <a href="/SKILL.md">SKILL.md</a> serve the same public Markdown. These describe usage, not
          private repositories or credentials.
        </p>
        <footer className="about-attribution">
          <p>Built by Andrew Melbourne</p>
          <nav aria-label="Andrew Melbourne links">
            <a href="https://x.com/melbourneandrew" aria-label="Andrew Melbourne on X">
              X
            </a>
            <a
              href="https://www.linkedin.com/in/melbourneandrew"
              aria-label="Andrew Melbourne on LinkedIn"
            >
              LinkedIn
            </a>
            <a
              href="https://github.com/Melbourneandrew/simplerepos"
              aria-label="Simple Repos on GitHub"
            >
              GitHub
            </a>
          </nav>
        </footer>
      </article>
    </Shell>
  );
}
