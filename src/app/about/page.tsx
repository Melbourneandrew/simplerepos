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
        <h2>Agent guidance</h2>
        <p>
          <a href="/llms.txt">llms.txt</a>, <a href="/skill.md">skill.md</a> and{" "}
          <a href="/SKILL.md">SKILL.md</a> serve the same public Markdown. These describe usage, not
          private repositories or credentials.
        </p>
      </article>
    </Shell>
  );
}
