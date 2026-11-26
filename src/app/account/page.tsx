import { Effect } from "effect";
import { redirect } from "next/navigation";
import { revokeCredential } from "@/modules/account/actions";
import { IssueForm } from "@/modules/account/interactive";
import { randomToken } from "@/modules/auth/server/security";
import { browserContext } from "@/modules/layout/server";
import { Shell, Unavailable } from "@/modules/layout/shell";
export const metadata = { title: "Account" };
export default async function Account({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; revoked?: string }>;
}) {
  const context = await browserContext().catch(() => undefined);
  if (!context)
    return (
      <Shell active="account">
        <Unavailable retry="/account" />
      </Shell>
    );
  if (!context.viewer) redirect("/login");
  const list = await Effect.runPromise(
    context.credentials.list(context.viewer.id).pipe(Effect.option),
  );
  const query = await searchParams;
  return (
    <Shell active="account">
      <section className="design-page">
        <h1>Account</h1>
        <p>
          Signed in as <strong>{context.viewer.username}</strong>.
        </p>
        <form action="/auth/logout" method="post">
          <button className="live-button" type="submit">
            Sign out
          </button>
        </form>
        <h2 id="git-credentials">Git credentials</h2>
        <p>
          Credentials expire after 30 days and authorize your repositories. Browser sign-out does
          not revoke them. Limit: 10 active and 20 new credentials per UTC hour.
        </p>
        {query.error ? (
          <p role="alert">
            Revocation was not confirmed. Retry; the credential may still be active.
          </p>
        ) : query.revoked ? (
          <p role="status">Credential revoked.</p>
        ) : null}
        {list._tag === "None" ? (
          <p role="alert">
            Credential list unavailable. <a href="/account">Retry</a>.
          </p>
        ) : list.value.length ? (
          <ul className="credential-list">
            {list.value.map((c) => (
              <li key={c.id}>
                <strong>{c.id}</strong>
                <p>
                  Issued {c.createdAt} · Expires {new Date(c.expiresAt).toISOString()}
                </p>
                <p>
                  {c.revokedAt !== null
                    ? "Revoked"
                    : c.expiresAt <= Date.now()
                      ? "Expired"
                      : "Active"}
                </p>
                {c.revokedAt === null && c.expiresAt > Date.now() ? (
                  <form action={revokeCredential}>
                    <input type="hidden" name="credentialId" value={c.id} />
                    <button className="live-button" type="submit">
                      Revoke
                    </button>
                  </form>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p>No Git credentials yet.</p>
        )}
        <IssueForm requestKey={randomToken()} />
        <p>
          For Git HTTPS, enter <code>{context.viewer.username}</code> as username and your
          credential as the password. If the one-time value is lost, revoke and issue another.
        </p>
      </section>
    </Shell>
  );
}
