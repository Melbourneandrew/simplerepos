import { Effect } from "effect";
import Link from "next/link";
import { browserContext } from "../../layout/server";
import { Shell, Unavailable } from "../../layout/shell";
export async function Directory({
  query = "",
  cursor,
  owner,
  mine = false,
}: {
  query?: string;
  cursor?: string;
  owner?: string;
  mine?: boolean;
}) {
  const active = owner ? undefined : mine ? "yours" : "all";
  const context = await browserContext().catch(() => undefined);
  if (!context)
    return (
      <Shell active={active}>
        <Unavailable />
      </Shell>
    );
  if (mine && !context.viewer)
    return (
      <Shell active={active}>
        <h1>Your repositories</h1>
        <p>
          <Link href="/login">Sign in</Link> to see your public and private repositories.
        </p>
      </Shell>
    );
  const scope = owner
    ? { kind: "owner" as const, owner }
    : mine
      ? { kind: "mine" as const }
      : { kind: "public" as const };
  const result = await Effect.runPromise(
    context.reads.directory(scope, context.viewer?.id, query, cursor).pipe(
      Effect.match({
        onSuccess: (page) => ({ ok: true as const, page }),
        onFailure: (error) => ({ ok: false as const, reason: error.reason }),
      }),
    ),
  );
  const path = owner ? `/${encodeURIComponent(owner)}` : "/";
  const params = new URLSearchParams({ q: query, ...(mine ? { scope: "mine" } : {}) });
  return (
    <Shell active={active}>
      <h1 className="sr-only">
        {owner ? `${owner}'s repositories` : mine ? "Your repositories" : "All repositories"}
      </h1>
      <div className="directory-toolbar">
        <form method="get" action={path} aria-label="Search repositories">
          {mine ? <input type="hidden" name="scope" value="mine" /> : null}
          <label htmlFor="q" className="sr-only">
            Search repositories
          </label>
          <input
            className="live-input"
            id="q"
            name="q"
            defaultValue={query}
            placeholder="Search repositories…"
          />
          <button className="live-button" type="submit">
            Search
          </button>
        </form>
        {context.viewer ? (
          <Link className="live-button" href="/new">
            New Repository
          </Link>
        ) : null}
      </div>
      {!result.ok ? (
        result.reason === "not_found" ? (
          <section className="empty-state">
            <h2>Unavailable</h2>
            <p>This owner is unavailable.</p>
          </section>
        ) : (
          <Unavailable retry={`${path}?${params}`} />
        )
      ) : (
        <>
          <div className="repo-list">
            {result.page.repositories.length ? (
              result.page.repositories.map((r) => (
                <article className="repo-row" key={`${r.owner}/${r.name}`}>
                  <h2>
                    <Link href={`/${r.owner}`}>{r.owner}</Link> /{" "}
                    <Link href={`/${r.owner}/${r.name}`}>{r.name}</Link>
                  </h2>
                  <span className="muted">{r.visibility}</span>
                  {r.description ? <p>{r.description}</p> : null}
                </article>
              ))
            ) : (
              <section className="empty-state">
                <h2>No repositories found</h2>
                <p>
                  {query
                    ? "Try another search."
                    : "There are no repositories to show in this view."}
                </p>
              </section>
            )}
          </div>
          {result.page.next ? (
            <Link href={`${path}?${params}&cursor=${encodeURIComponent(result.page.next)}`}>
              Next page
            </Link>
          ) : null}
          {cursor ? (
            <p>
              <Link href={`${path}?${params}`}>First page</Link>
            </p>
          ) : null}
        </>
      )}
    </Shell>
  );
}
