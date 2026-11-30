import { getCloudflareContext } from "@opennextjs/cloudflare";
import { signInPresentation } from "@/modules/auth/sign-in-presentation";
import { Shell } from "@/modules/layout/shell";
export const metadata = { title: "Sign in" };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  const presentation = signInPresentation(
    await getCloudflareContext({ async: true })
      .then(({ env }) => env.ACCESS_GOOGLE_CHOOSER_VERIFIED)
      .catch(() => undefined),
  );
  return (
    <Shell active="login" signIn>
      <section className="signin-panel" aria-labelledby="signin-heading">
        <h1 id="signin-heading">Sign in</h1>
        {error ? (
          <p role="alert">
            Sign-in could not be completed. Please try again. No account has been assumed.
          </p>
        ) : null}
        {presentation.hint ? <p className="field-note">{presentation.hint}</p> : null}
        <div className="signin-providers">
          <form action="/auth/start" method="post">
            <button className="live-button" type="submit">
              {presentation.label}
            </button>
          </form>
        </div>
      </section>
    </Shell>
  );
}
