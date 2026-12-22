import { Effect } from "effect";
import { redirect } from "next/navigation";
import { CreateForm } from "@/modules/account/interactive";
import { randomToken } from "@/modules/auth/server/security";
import { browserContext } from "@/modules/layout/server";
import { Shell, Unavailable } from "@/modules/layout/shell";
export default async function New() {
  const context = await browserContext().catch(() => undefined);
  if (!context)
    return (
      <Shell>
        <Unavailable retry="/new" />
      </Shell>
    );
  if (!context.viewer) redirect("/login");
  const pending = await Effect.runPromise(
    context.metadata.pending(context.viewer.id).pipe(Effect.option),
  );
  return (
    <Shell>
      <section className="narrow-form">
        <h1>Create a repository</h1>
        <CreateForm owner={context.viewer.username} requestKey={randomToken()} />
        <p className="field-note">
          Limits: 10 reservations per account, 100 per installation, and five new repositories per
          account per UTC hour. Incomplete creations count until storage absence is confirmed.
        </p>
        {pending._tag === "None" ? (
          <p role="alert">
            Incomplete creations could not be loaded. Retry before creating a duplicate.
          </p>
        ) : pending.value.length ? (
          <section>
            <h2>Pending operations</h2>
            {pending.value.map((r) => (
              <details key={r.id}>
                <summary>
                  {r.name} — {r.status}
                </summary>
                {r.requestKey ? (
                  <CreateForm
                    owner={context.viewer?.username ?? ""}
                    requestKey={r.requestKey}
                    initial={{
                      name: r.name,
                      description: r.description,
                      visibility: r.visibility,
                      requestKey: r.requestKey,
                    }}
                  />
                ) : (
                  <a href={`/${context.viewer?.username}/${r.name}/settings`}>
                    Review repository settings
                  </a>
                )}
              </details>
            ))}
          </section>
        ) : null}
      </section>
    </Shell>
  );
}
