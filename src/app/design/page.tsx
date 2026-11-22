import { Shell } from "@/modules/layout/shell";
export const metadata = { title: "System design" };
export default function Design() {
  return (
    <Shell>
      <article className="design-page">
        <p className="eyebrow">UNDER THE HOOD</p>
        <h1>Small on purpose.</h1>
        <p className="subheading">One Worker. Git storage. A little metadata.</p>
        <div className="architecture">
          <span>Browser / Git client</span>
          <b>↓</b>
          <span>
            Next.js on Workers <small>OpenNext · server rendering · authorization</small>
          </span>
          <b>↓</b>
          <div>
            <span>
              Artifacts<small>Git objects & refs</small>
            </span>
            <span>
              D1<small>Accounts & permissions</small>
            </span>
          </div>
        </div>
        <h2>One familiar address.</h2>
        <p>
          A repository lives at <code>/username/repository</code>. Its Git remote lives at{" "}
          <code>/username/repository.git</code>. Public repositories are readable by everyone.
          Private repositories and all pushes require the owner.
        </p>
        <h2>Access for people. Tokens for Git.</h2>
        <p>
          Cloudflare Access protects the sign-in callback. The server verifies its signed identity
          token and creates a secure application session. Other pages stay reachable so public
          repositories can actually be public.
        </p>
        <p>
          Git clients use revocable application tokens. The Worker checks repository permissions,
          mints a short-lived Artifacts credential, and streams the Git request upstream. Artifacts
          credentials never reach the client.
        </p>
        <h2>Keep Git in Git storage.</h2>
        <p>
          Artifacts holds commits, trees, blobs, branches, and tags. D1 holds usernames, visibility,
          ownership, sessions, and hashed application tokens. The repository browser reads Artifacts
          directly on the server.
        </p>
        <h2>What works in this prototype</h2>
        <p>
          Repository browsing, file views, branch navigation, commit history, search, and creation
          forms. Pages render on the server. New preview repositories are kept in an HTTP-only
          browser cookie for one day.
        </p>
        <h2>What comes next</h2>
        <p>
          Connect Cloudflare Access, apply the D1 schema, replace sample data with Artifacts reads,
          and exercise real clone and push through the authorization proxy. Private labels currently
          illustrate the UI; this prototype contains no private source data.
        </p>
        <h2>Decisions to make together</h2>
        <ul>
          <li>Keep the narrow layout, or give code more room?</li>
          <li>Owner-only private repositories, or invite-only collaborators later?</li>
          <li>Application Git tokens first, or a credential helper for Access?</li>
          <li>Read-only code browser first, or include commit diffs in v1?</li>
        </ul>
      </article>
    </Shell>
  );
}
