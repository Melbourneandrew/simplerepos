import { Effect } from "effect";
import { notFound } from "next/navigation";
import { browserContext } from "@/modules/layout/server";
import { Shell } from "@/modules/layout/shell";
import { repositoryBase } from "../browser/urls";
import { changeRepository } from "../server/settings-actions";
import { Frame } from "./repository-views";

export async function RepositorySettings({
  params,
  searchParams,
}: PageProps<"/[username]/[repo]/settings">) {
  const { username, repo: name } = await params;
  const { viewer, metadata, settings } = await browserContext();
  if (!viewer || viewer.username !== username) notFound();
  const row = await Effect.runPromise(metadata.reservation(viewer.id, name));
  if (!row) notFound();
  const { id, visibility, description, defaultBranch } = row;
  const target = { id, name, visibility };
  const pending = row.status !== "ready";
  if (pending && !(await Effect.runPromise(settings.pending(viewer.id, target)))) notFound();
  const publish = visibility === "private";
  const { error } = await searchParams;
  const full = `${username}/${name}`;
  return (
    <Shell>
      <Frame
        base={repositoryBase(username, name)}
        path={[]}
        section="settings"
        repository={{
          owner: username,
          isOwner: true,
          name,
          description,
          defaultBranch,
          visibility,
        }}
      >
        <div className="repo-settings">
          {error && (
            <p role="alert">
              {error === "name"
                ? "The repository name didn’t match."
                : error === "publish"
                  ? "Confirm that you want to publish this repository."
                  : "Couldn’t confirm the change. Check the current status before retrying."}
            </p>
          )}
          {!pending && (
            <section>
              <h2>Visibility</h2>
              <p>
                {publish
                  ? "Only you can read this repository. Publishing makes all files, branches and history available to anyone."
                  : "Anyone can browse and clone this repository. Making it private won’t remove existing copies."}
              </p>
              <form action={changeRepository.bind(null, target, "toggle")}>
                {publish && (
                  <label>
                    <input type="checkbox" name="publish" value="yes" required /> I want to publish
                    the entire repository.
                  </label>
                )}
                <button className="live-button" type="submit">
                  Make {publish ? "public" : "private"}
                </button>
              </form>
            </section>
          )}
          <section>
            <h2>{pending ? "Deletion pending" : "Delete repository"}</h2>
            <p>
              {pending
                ? "Access is blocked. Retry to finish removing storage."
                : "This permanently deletes all branches, files and history. You can’t undo this."}
            </p>
            <form action={changeRepository.bind(null, target, "remove")}>
              <label>
                Type <strong>{full}</strong> to confirm
                <input className="live-input" name="confirm" autoComplete="off" required />
              </label>
              <button type="submit" className="live-button destructive">
                {pending ? "Retry deletion" : "Delete repository"}
              </button>
            </form>
          </section>
        </div>
      </Frame>
    </Shell>
  );
}
