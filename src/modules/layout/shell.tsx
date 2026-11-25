import Link from "next/link";
import { browserContext } from "./server";
export async function Shell({
  children,
  active,
}: {
  children: React.ReactNode;
  home?: boolean;
  active?: "all" | "yours";
}) {
  const identity = await browserContext()
    .then((c) => ({ user: c.viewer, failed: false }))
    .catch(() => ({ user: undefined, failed: true }));
  return (
    <div className="page">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="compact-header">
        <Link className="wordmark" href="/">
          Simple Repos
        </Link>
        <nav className="topnav" aria-label="Main navigation">
          <Link href="/" aria-current={active === "all" ? "page" : undefined}>
            All Repositories
          </Link>
          <Link href="/?scope=mine" aria-current={active === "yours" ? "page" : undefined}>
            Your Repositories
          </Link>
          <Link href={identity.user ? "/account" : "/login"}>
            {identity.user ? "Account" : "Sign in"}
          </Link>
        </nav>
      </header>
      <main id="main">
        {identity.failed ? (
          <p className="notice" role="status">
            Account services are temporarily unavailable. No private data is shown.
          </p>
        ) : null}
        {children}
      </main>
      <footer>
        <Link href="/">Simple Repos</Link>
        <Link href="/about">About</Link>
      </footer>
    </div>
  );
}
export function Unavailable({ retry = "/" }: { retry?: string }) {
  return (
    <section className="empty-state">
      <h1>Temporarily unavailable</h1>
      <p>We couldn’t load this view. Nothing has been treated as an empty result.</p>
      <Link href={retry}>Try again</Link>
    </section>
  );
}
