import { Effect } from "effect";
import type { makeGitCredentials } from "../git/credentials";
import type { makeRepositoryCreation } from "../repositories/server/creation";
import { errorMessage, type FormState, formValue } from "./forms";

type Context = {
  viewer?: { id: string; username: string };
  canonicalOrigin: string;
  credentials: ReturnType<typeof makeGitCredentials>;
  creation: ReturnType<typeof makeRepositoryCreation>;
};
/** load performs primary session lookup on every invocation, never trusts a form owner. */
export function makeAccountCommands(
  load: () => Promise<Context>,
  origin: () => Promise<string | null>,
) {
  async function authorized() {
    const c = await load();
    if (!c.viewer || (await origin()) !== c.canonicalOrigin) throw Error("Unauthorized");
    return { ...c, viewer: c.viewer };
  }
  return {
    async issue(data: FormData): Promise<FormState> {
      try {
        const c = await authorized();
        return await Effect.runPromise(
          c.credentials
            .issue(c.viewer.id, formValue(data, "requestKey", 128))
            .pipe(
              Effect.match({
                onFailure: (e) => ({
                  error: errorMessage("reason" in e ? e.reason : "unavailable"),
                }),
                onSuccess: (r) =>
                  r.created
                    ? {
                        secret: r.secret,
                        message: "Copy this credential now. It will not be shown again.",
                      }
                    : {
                        message:
                          "This request already issued a credential. Its secret cannot be shown again; revoke it from Account and issue a new one.",
                      },
              }),
            ),
        );
      } catch {
        return { error: "Unable to issue a credential. Sign in again or retry this same request." };
      }
    },
    async revoke(data: FormData) {
      try {
        const c = await authorized();
        await Effect.runPromise(
          c.credentials.revoke(c.viewer.id, formValue(data, "credentialId", 128)),
        );
        return true;
      } catch {
        return false;
      }
    },
    async create(data: FormData): Promise<{ state: FormState; location?: string }> {
      try {
        const c = await authorized();
        const result = await Effect.runPromise(
          c.creation
            .create(c.viewer.id, {
              name: formValue(data, "name", 100),
              description: formValue(data, "description", 180),
              visibility: formValue(data, "visibility", 7),
              requestKey: formValue(data, "requestKey", 64),
            })
            .pipe(
              Effect.match({
                onFailure: (e) => ({ ok: false as const, reason: e.reason }),
                onSuccess: (value) => ({ ok: true as const, value }),
              }),
            ),
        );
        if (!result.ok) return { state: { error: errorMessage(result.reason) } };
        if (result.value.kind === "resume") {
          const r = result.value.repository;
          return {
            state: {
              message:
                "An incomplete creation already owns this name. Resume its original settings below.",
              resume: {
                name: r.name,
                description: r.description,
                visibility: r.visibility,
                requestKey: r.requestKey ?? "",
              },
            },
          };
        }
        return { state: {}, location: `/${c.viewer.username}/${result.value.repository.name}` };
      } catch {
        return {
          state: { error: "Unable to confirm creation. Sign in again or retry this same request." },
        };
      }
    },
  };
}
