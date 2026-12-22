import { GitBranch, GitCommitHorizontal } from "lucide-react";
import Link from "next/link";
import { readOutcome } from "../browser/outcome";
import { authorTimestamp, browserUrl } from "../browser/urls";
import type { makeRepositoryReads, ReadRequest, RevisionSelection } from "../server/reads";
import { Clone, Frame, Notice } from "./repository-views";

/** History must not depend on tree size, README availability or inline preview limits. */
export async function RepositoryHistory({
  reads,
  request,
  selection,
  cursor,
  base,
  path,
  canonicalOrigin,
}: {
  reads: Pick<ReturnType<typeof makeRepositoryReads>, "resolve" | "history" | "branches">;
  request: ReadRequest;
  selection: RevisionSelection;
  cursor?: string;
  base: string;
  path: string[];
  canonicalOrigin: string;
}) {
  const retry = (revision?: string) =>
    browserUrl(
      base,
      "commits",
      path,
      revision ?? (selection.kind === "commit" ? selection.hash : undefined),
      { branch: selection.kind === "branch" ? selection.name : undefined, cursor },
    );
  // An immutable history request already has everything history() needs. In
  // particular it must still work when ref discovery or root content is broken.
  const resolution =
    selection.kind === "commit" ? undefined : await readOutcome(reads.resolve(request, selection));
  if (resolution && !resolution.ok) {
    return (
      <>
        <Notice error={resolution.error} retry={retry(resolution.error.revision)} />
        <Link
          prefetch={false}
          href={browserUrl(base, "branches", path, resolution.error.revision, {
            branchView: "commits",
          })}
        >
          Browse branches
        </Link>
      </>
    );
  }
  const snapshot = resolution?.ok ? resolution.value : undefined;
  const remote = `${canonicalOrigin.replace(/\/$/, "")}${base}.git`;
  if (snapshot?.kind === "empty")
    return (
      <Frame repository={snapshot.repository} base={base} path={path} section="commits">
        <section className="empty-repo">
          <h2>A fresh start.</h2>
          <p>This repository is ready for its first commit.</p>
          <Clone remote={remote} visibility={snapshot.repository.visibility} />
          <h3>Push your first commit</h3>
          <pre>{`git init\ngit add .\ngit commit -m "Initial commit"\ngit branch -M main\ngit remote add origin ${remote}\ngit push -u origin main`}</pre>
        </section>
      </Frame>
    );
  const revision =
    selection.kind === "commit"
      ? selection.hash
      : snapshot?.kind === "resolved"
        ? snapshot.revision
        : undefined;
  if (!revision) return <Notice error={{ reason: "revision_missing" }} retry={retry()} />;
  const history = await readOutcome(reads.history(request, revision, cursor));
  if (!history.ok) return <Notice error={history.error} retry={retry(revision)} />;
  return (
    <Frame
      repository={history.value.repository}
      base={base}
      revision={revision}
      path={path}
      section="commits"
    >
      <div className="code-toolbar">
        <Link
          className="branch-switch"
          prefetch={false}
          href={browserUrl(base, "branches", path, revision, { branchView: "commits" })}
          title="Browse all branches"
        >
          <GitBranch size={15} />{" "}
          <span>
            {snapshot?.kind === "resolved"
              ? (snapshot.selectedBranch ?? revision.slice(0, 7))
              : revision.slice(0, 7)}
          </span>{" "}
          Switch branches
        </Link>
        <Clone remote={remote} visibility={history.value.repository.visibility} />
      </div>
      <div className="history-heading">
        <h2>First-parent history</h2>
        <span>
          Pinned at <code title={revision}>{revision.slice(0, 7)}</code>
        </span>
      </div>
      <div className="bordered-list">
        {history.value.result.commits.map((commit) => (
          <div className="commit-row" key={commit.hash}>
            <GitCommitHorizontal size={16} />
            <div>
              <Link
                prefetch={false}
                className="commit-message"
                href={browserUrl(base, "commit", path, commit.hash, { commit: commit.hash })}
              >
                {commit.message.split("\n")[0]}
              </Link>
              <p>
                {commit.author.name} · {authorTimestamp(commit.authoredAt)}
              </p>
            </div>
            <code className="hash">{commit.hash.slice(0, 7)}</code>
          </div>
        ))}
      </div>
      {history.value.result.next ? (
        <Link
          prefetch={false}
          href={browserUrl(base, "commits", path, revision, { cursor: history.value.result.next })}
        >
          Older commits
        </Link>
      ) : (
        <p className="history-end">End of first-parent history.</p>
      )}
    </Frame>
  );
}
