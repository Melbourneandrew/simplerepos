import { Shell } from "@/modules/layout/shell";
export const metadata = { title: "Sign in" };
export default async function Login({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <Shell>
      <section className="narrow-form">
        <h1>Sign in</h1>
        {error ? (
          <p role="alert">
            Sign-in could not be completed. Please try again. No account has been assumed.
          </p>
        ) : null}
        <form action="/auth/start" method="post">
          <button className="live-button" type="submit">
            Continue with Cloudflare Access
          </button>
        </form>
      </section>
    </Shell>
  );
}
