import { Shell } from "@/modules/layout/shell";
export const metadata = { title: "Sign in" };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <Shell active="login" signIn>
      <section className="signin-panel" aria-labelledby="signin-heading">
        <h1 id="signin-heading">Sign in</h1>
        {error ? (
          <p role="alert">
            Sign-in could not be completed. Please try again. No account has been assumed.
          </p>
        ) : null}
        <div className="signin-providers">
          <form action="/auth/start" method="post">
            <button className="live-button" type="submit">
              Continue with Cloudflare Access
            </button>
          </form>
        </div>
      </section>
    </Shell>
  );
}
