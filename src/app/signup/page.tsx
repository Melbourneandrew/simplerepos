import { Effect } from "effect";
import { redirect } from "next/navigation";
import { CanonicalName } from "@/modules/account/interactive";
import { browserContext } from "@/modules/layout/server";
import { Shell, Unavailable } from "@/modules/layout/shell";
export default async function Signup({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const context = await browserContext().catch(() => undefined);
  if (!context)
    return (
      <Shell>
        <Unavailable retry="/signup" />
      </Shell>
    );
  if (context.viewer) redirect("/account");
  const proof = await Effect.runPromise(
    context.auth.proof(context.proof).pipe(
      Effect.match({
        onSuccess: () => "valid" as const,
        onFailure: (error) =>
          ["expired", "intent", "request"].includes(error.reason)
            ? ("expired" as const)
            : ("unavailable" as const),
      }),
    ),
  );
  if (proof === "unavailable")
    return (
      <Shell>
        <Unavailable retry="/signup" />
      </Shell>
    );
  if (proof === "expired") redirect("/login?error=expired");
  const { error } = await searchParams;
  const messages: Record<string, string> = {
    username: "Use 3–39 letters or digits, with hyphens only inside the name.",
    reserved: "This username is reserved. Choose another.",
    conflict: "That username is taken. Choose another.",
    account_rate:
      "This installation admits at most 100 new accounts per UTC hour. Retry after the next UTC hour; sign in again if verification expires.",
  };
  return (
    <Shell>
      <section className="narrow-form">
        <h1>Choose your username</h1>
        <p>Your username is permanent and identifies your repository addresses.</p>
        {error ? (
          <p role="alert">{messages[error] ?? "Setup could not be completed. Try again."}</p>
        ) : null}
        <form action="/auth/complete" method="post">
          <label htmlFor="username">Username</label>
          <CanonicalName name="username" minLength={3} maxLength={39} />
          <button className="live-button" type="submit">
            Create account
          </button>
        </form>
      </section>
    </Shell>
  );
}
