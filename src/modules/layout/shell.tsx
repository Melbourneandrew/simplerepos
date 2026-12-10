import Link from "next/link";
import { browserContext } from "./server";
export async function Shell({
  children,
  active,
  signIn = false,
}: {
  children: React.ReactNode;
  active?: "all" | "yours" | "about" | "login" | "account";
  signIn?: boolean;
}) {
  const identity = await browserContext()
    .then((c) => ({ user: c.viewer, failed: false }))
    .catch(() => ({ user: undefined, failed: true }));
  return (
    <div
      className={`page${active === "all" || active === "yours" ? " directory-page" : ""}${signIn ? " signin-page" : ""}`}
    >
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      <header className="compact-header">
        <Link prefetch={false} className="wordmark" href="/">
          Simple Repos
        </Link>
        <nav className="topnav" aria-label="Main navigation">
          <Link prefetch={false} href="/" aria-current={active === "all" ? "page" : undefined}>
            All Repositories
          </Link>
          <Link
            prefetch={false}
            href="/?scope=mine"
            aria-current={active === "yours" ? "page" : undefined}
          >
            Your Repositories
          </Link>
          <Link
            prefetch={false}
            href="/about"
            aria-current={active === "about" ? "page" : undefined}
          >
            About
          </Link>
          <Link
            prefetch={false}
            href={identity.user ? "/account" : "/login"}
            aria-current={active === (identity.user ? "account" : "login") ? "page" : undefined}
          >
            {identity.user ? "Account" : "Sign In"}
          </Link>
        </nav>
      </header>
      <main id="main" className={signIn ? "signin-main" : undefined}>
        {identity.failed ? (
          <p className="notice" role="status">
            Account services are temporarily unavailable. No private data is shown.
          </p>
        ) : null}
        {children}
      </main>
    </div>
  );
}
export function Unavailable({ retry = "/" }: { retry?: string }) {
  return (
    <section className="empty-state">
      <h1>Temporarily unavailable</h1>
      <p>We couldn’t load this view. Nothing has been treated as an empty result.</p>
      <Link prefetch={false} href={retry}>
        Try again
      </Link>
    </section>
  );
}
