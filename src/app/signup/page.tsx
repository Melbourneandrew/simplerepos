import { Shell } from "@/modules/layout/shell";
import { createPreviewAccount } from "@/modules/repositories/server/actions";
import { Button } from "@/modules/shared/ui/button";
import { Input } from "@/modules/shared/ui/input";
import { Label } from "@/modules/shared/ui/label";
export const metadata = { title: "Choose your username" };
export default async function Signup({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { error } = await searchParams;
  return (
    <Shell>
      <div className="narrow-form">
        <p className="eyebrow">MAKE YOURSELF AT HOME</p>
        <h1>What should we call you?</h1>
        <p className="subheading">Your username is the home for your repositories.</p>
        <form action={createPreviewAccount}>
          {error ? (
            <p className="form-error" role="alert">
              Choose 1–39 lowercase letters, numbers, or hyphens, starting and ending with a letter
              or number. Reserved names are unavailable.
            </p>
          ) : null}
          <div className="field">
            <Label htmlFor="username">Username</Label>
            <Input
              id="username"
              name="username"
              required
              maxLength={39}
              placeholder="your-name…"
              autoComplete="username"
              spellCheck={false}
            />
            <p className="field-note">Your repositories will live at /your-name/repository.</p>
          </div>
          <p className="notice">Preview setup only. No account or identity is created.</p>
          <Button type="submit" className="light-button">
            Choose username
          </Button>
        </form>
      </div>
    </Shell>
  );
}
