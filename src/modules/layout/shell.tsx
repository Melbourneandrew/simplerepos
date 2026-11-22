import Link from "next/link";
import { viewer } from "@/modules/repositories/server/queries";
export async function Shell({
  children,
  home = false,
  active,
}: {
  children: React.ReactNode;
  home?: boolean;
  active?: "all" | "yours";
}) {
  const user = await viewer();
  return (
    <div className="page">
      <a href="#main" className="skip-link">
        Skip to content
      </a>
      {home ? (
        <header className="masthead">
          <Link className="wordmark" href="/">
            simplerepos<span className="wordmark-dot">.</span>
          </Link>
          <div className="masthead-note">simple file repository host</div>
        </header>
      ) : null}
      <nav className="topnav" aria-label="Main navigation">
        <Link
          className={active === "all" ? "active-nav" : undefined}
          aria-current={active === "all" ? "page" : undefined}
          href="/"
        >
          All Repositories
        </Link>
        <Link
          className={active === "yours" ? "active-nav" : undefined}
          aria-current={active === "yours" ? "page" : undefined}
          href={`/${user}`}
        >
          Your Repositories
        </Link>
      </nav>
      <main id="main">{children}</main>
      <footer>
        <Link href="/">simplerepos</Link>
        <span>Just Git. Just yours.</span>
        <Link href="/design">Under the hood</Link>
      </footer>
    </div>
  );
}
