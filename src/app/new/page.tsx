import { Globe, LockKeyhole } from "lucide-react";
import Link from "next/link";
import { Shell } from "@/modules/layout/shell";
import { createPreviewRepository } from "@/modules/repositories/server/actions";
import { viewer } from "@/modules/repositories/server/queries";
import { Button } from "@/modules/shared/ui/button";
import { Input } from "@/modules/shared/ui/input";
import { Label } from "@/modules/shared/ui/label";
export const metadata = { title: "New repository" };
const errors: Record<string, string> = {
  name: "Use 1–39 lowercase letters, numbers, or hyphens. Start and end with a letter or number. Choose a non-reserved name.",
  exists: "You already have a repository with that name. Choose another.",
  limit: "This preview supports six new repositories per browser session.",
};
export default async function New({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const [{ error }, user] = await Promise.all([searchParams, viewer()]);
  return (
    <Shell>
      <div className="narrow-form">
        <p className="eyebrow">SOMETHING NEW</p>
        <h1>Create a repository</h1>
        <p className="subheading">Every good project starts somewhere.</p>
        <form action={createPreviewRepository}>
          {error ? (
            <p role="alert" className="form-error">
              {errors[error] || "Please try again."}
            </p>
          ) : null}
          <div className="field">
            <Label htmlFor="name">
              Repository name <span className="required">*</span>
            </Label>
            <div className="owner-input">
              <span>{user} /</span>
              <Input
                id="name"
                name="name"
                placeholder="my-next-idea…"
                required
                pattern="[a-z0-9][a-z0-9-]{0,38}"
                maxLength={39}
                autoComplete="off"
                spellCheck={false}
              />
            </div>
            <p className="field-note">
              Short and memorable. Lowercase letters, numbers, and hyphens.
            </p>
          </div>
          <div className="field">
            <Label htmlFor="description">
              Description <span className="muted">(optional)</span>
            </Label>
            <Input
              id="description"
              name="description"
              maxLength={180}
              placeholder="A little about what you’re building…"
              autoComplete="off"
            />
          </div>
          <fieldset className="visibility-options">
            <legend>Visibility</legend>
            <label>
              <input type="radio" name="visibility" value="public" />
              <Globe size={18} />
              <span>
                <strong>Public</strong>
                <small>Anyone can see and clone this repository.</small>
              </span>
            </label>
            <label>
              <input type="radio" name="visibility" value="private" defaultChecked />
              <LockKeyhole size={18} />
              <span>
                <strong>Private</strong>
                <small>Only you can see and access this repository.</small>
              </span>
            </label>
          </fieldset>
          <p className="notice">
            This creates a preview repository in this browser. Live storage comes next.
          </p>
          <div className="form-actions">
            <Button type="submit" className="light-button">
              Create repository
            </Button>
            <Link href="/">Cancel</Link>
          </div>
        </form>
      </div>
    </Shell>
  );
}
