import { ShieldCheck } from "lucide-react";
import Link from "next/link";
import { Shell } from "@/modules/layout/shell";
import { Button } from "@/modules/shared/ui/button";
export const metadata = { title: "Sign in" };
export default function Login() {
  return (
    <Shell>
      <section className="auth-page">
        <ShieldCheck size={30} strokeWidth={1.3} />
        <h1>
          A home for your code.
          <br />A key that’s already yours.
        </h1>
        <p>
          Sign in with Cloudflare Access.
          <br />
          No new password to remember.
        </p>
        <Button disabled className="light-button access-button">
          <ShieldCheck size={16} />
          Continue with Cloudflare Access
        </Button>
        <p className="field-note">Cloudflare Access is not connected in this prototype.</p>
        <div className="auth-divider" />
        <Button asChild variant="outline">
          <Link href="/signup">Preview account setup</Link>
        </Button>
        <p className="field-note">Explore the account flow using sample data.</p>
      </section>
    </Shell>
  );
}
