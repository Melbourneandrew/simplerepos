import { Effect } from "effect";
import { redirect } from "next/navigation";
import { revokeCredential } from "@/modules/account/actions";
import { AgentPrompt } from "@/modules/account/agent-prompt";
import { CredentialTable } from "@/modules/account/credential-table";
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
      <section className="account-settings" aria-labelledby="account-heading">
        <header className="account-identity">
          <div>
            <h1 id="account-heading">Account</h1>
            <p>
              Signed in as <strong>{context.viewer.username}</strong>.
            </p>
          </div>
          <form action="/auth/logout" method="post">
            <button className="live-button" type="submit">
              Sign out
            </button>
          </form>
        </header>
        <section className="account-section" aria-labelledby="git-credentials">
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
            <CredentialTable
              credentials={list.value}
              now={Date.now()}
              revokeAction={revokeCredential}
            />
          ) : (
            <div className="account-empty">
              <p>No Git credentials yet.</p>
              <p className="muted">Issue a credential below to connect over Git HTTPS.</p>
            </div>
          )}
          <IssueForm requestKey={randomToken()} />
          <p>
            For Git HTTPS, enter <code>{context.viewer.username}</code> as username and your
            credential as the password. If the one-time value is lost, revoke and issue another.
          </p>
        </section>
        <section className="account-section" aria-labelledby="agent-setup">
          <h2 id="agent-setup">Connect an agent</h2>
          <p>Give your agent the setup instructions without sharing credentials in the prompt.</p>
          <AgentPrompt />
        </section>
      </section>
    </Shell>
  );
}
