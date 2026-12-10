import { getCloudflareContext } from "@opennextjs/cloudflare";
import { Cloud } from "lucide-react";
import { googleAudience } from "@/modules/auth/sign-in-presentation";
import { Shell } from "@/modules/layout/shell";
export const metadata = { title: "Sign In" };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const [{ error }, google] = await Promise.all([
    searchParams,
    getCloudflareContext({ async: true })
      .then(({ env }) => googleAudience(env.ACCESS_GOOGLE_AUD, env.ACCESS_AUD))
      .catch(() => undefined),
  ]);
  return (
    <Shell active="login" signIn>
      <section className="signin-panel" aria-labelledby="signin-heading">
        <h1 id="signin-heading">Sign In</h1>
        {error ? (
          <p role="alert">
            Sign-in could not be completed. Please try again. No account has been assumed.
          </p>
        ) : null}
        <div className="signin-providers">
          {google ? (
            <form action="/auth/google-start" method="post">
              <button className="live-button google-button" type="submit">
                <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24">
                  <path
                    fill="#4285F4"
                    d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.76h3.57c2.09-1.92 3.27-4.74 3.27-8.09Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.76c-.98.66-2.23 1.05-3.71 1.05-2.86 0-5.29-1.93-6.16-4.53H2.15v2.84A11 11 0 0 0 12 23Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.84 14.1a6.6 6.6 0 0 1 0-4.2V7.06H2.15a11 11 0 0 0 0 9.88Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 5.37c1.62 0 3.07.56 4.21 1.64l3.15-3.15A10.56 10.56 0 0 0 12 1a11 11 0 0 0-9.85 6.06L5.84 9.9C6.71 7.3 9.14 5.37 12 5.37Z"
                  />
                </svg>
                Sign in with Google
              </button>
            </form>
          ) : null}
          <form action="/auth/start" method="post">
            <button className="live-button" type="submit">
              <Cloud aria-hidden="true" size={18} />
              Continue with Cloudflare Access
            </button>
          </form>
        </div>
        <p className="field-note">Use Cloudflare Access for an email code.</p>
      </section>
    </Shell>
  );
}
