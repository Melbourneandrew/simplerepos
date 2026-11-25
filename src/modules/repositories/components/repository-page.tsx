import { ChevronDown, GitBranch, GitCommitHorizontal } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { browserContext } from "@/modules/layout/server";
import { Shell } from "@/modules/layout/shell";
import { readOutcome } from "../browser/outcome";
import {
  browserUrl,
  parseView,
  type Query,
  rawUrl,
  repositoryBase,
  type Section,
} from "../browser/urls";

type Props = {
  params: Promise<{ username: string; repo: string; view?: string[] }>;
  searchParams: Promise<Query>;
};

import { authorTimestamp } from "../browser/urls";
import { Branches, Clone, Content, Frame, Notice } from "./repository-views";
export async function RepositoryPage({ params, searchParams }: Props) {
  const { username, repo: name, view = [] } = await params;
  const base = repositoryBase(username, name);
  let parsed: ReturnType<typeof parseView>;
  try {
    parsed = parseView(view, await searchParams);
  } catch (error) {
    return (
      <Shell>
        <Notice
          error={{ reason: error instanceof Error ? error.message : "request" }}
          retry={base}
        />
      </Shell>
    );
  }
  const { section, path, selection, cursor } = parsed;
  const link = (revision?: string, target: Section = section) =>
    browserUrl(
      base,
      target,
      path,
      revision ?? (selection.kind === "commit" ? selection.hash : undefined),
      {
        branch: selection.kind === "branch" ? selection.name : undefined,
        cursor,
        commit: section === "commit" ? view[1] : undefined,
      },
    );
  let context: Awaited<ReturnType<typeof browserContext>>;
  try {
    context = await browserContext();
  } catch {
    return (
      <Shell>
        <Notice error={{ reason: "unavailable" }} retry={link()} />
      </Shell>
    );
  }
  const { reads, viewer, canonicalOrigin } = context;
  const request = { owner: username, name, viewerId: viewer?.id };
  if (section === "branches") {
    const result = await readOutcome(reads.branches(request));
    return (
      <Shell>
        {result.ok ? (
          <Frame
            repository={result.value.repository}
            base={base}
            revision={selection.kind === "commit" ? selection.hash : undefined}
            path={path}
            section={section}
          >
            <h2>Branches</h2>
            <Branches
              branches={result.value.branches}
              selected={
                selection.kind === "branch" ? selection.name : result.value.repository.defaultBranch
              }
              base={base}
              section={section}
              path={path}
            />
          </Frame>
        ) : (
          <Notice error={result.error} retry={link()} />
        )}
      </Shell>
    );
  }
  if (section === "commit") {
    const result = await readOutcome(reads.commit(request, view[1]));
    if (!result.ok)
      return (
        <Shell>
          <Notice error={result.error} retry={link()} />
        </Shell>
      );
    const { repository, revision, result: commit } = result.value;
    return (
      <Shell>
        <Frame
          repository={repository}
          base={base}
          revision={revision}
          path={path}
          section={section}
        >
          <h2>Commit details</h2>
          <div className="notice">
            <code>{commit.hash}</code>
            <p>
              {commit.author.name} &lt;{commit.author.email}&gt;
            </p>
            <p>Author timestamp: {authorTimestamp(commit.authoredAt)}</p>
          </div>
          <pre className="source-code">{commit.message}</pre>
          <h3>Parents</h3>
          {commit.parents.length ? (
            <ul>
              {commit.parents.map((parent) => (
                <li key={parent}>
                  <Link href={browserUrl(base, "commit", path, parent, { commit: parent })}>
                    {parent}
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p>No parents (root commit).</p>
          )}
          <Link href={browserUrl(base, "tree", path, revision)}>Browse this commit</Link>
        </Frame>
      </Shell>
    );
  }
  const result = await readOutcome(
    reads.browse(request, selection, section === "commits" ? [] : path),
  );
  if (!result.ok) {
    const pinned = result.error.revision;
    const branches = ["default_missing", "revision_missing", "missing_path"].includes(
      result.error.reason,
    )
      ? await readOutcome(reads.branches(request))
      : undefined;
    const body = (
      <>
        <Notice
          error={result.error}
          retry={link(pinned)}
          root={browserUrl(
            base,
            "code",
            [],
            pinned ?? (selection.kind === "commit" ? selection.hash : undefined),
            { branch: selection.kind === "branch" ? selection.name : undefined },
          )}
        />
        {branches?.ok ? (
          <Branches branches={branches.value.branches} base={base} section={section} path={path} />
        ) : null}
        {pinned && ["oversized", "unsupported"].includes(result.error.reason) && path.length ? (
          <a href={rawUrl(base, pinned, path)}>Try Raw (10 MiB limit; otherwise use Git)</a>
        ) : null}
      </>
    );
    return (
      <Shell>
        {branches?.ok ? (
          <Frame
            repository={branches.value.repository}
            base={base}
            revision={pinned}
            path={path}
            section={section}
          >
            {body}
          </Frame>
        ) : (
          body
        )}
      </Shell>
    );
  }
  const data = result.value;
  const remote = `${canonicalOrigin.replace(/\/$/, "")}${base}.git`;
  if (data.kind === "empty")
    return (
      <Shell>
        <Frame repository={data.repository} base={base} path={path} section={section}>
          <section className="empty-repo">
            <h2>A fresh start.</h2>
            <p>This repository is ready for its first commit.</p>
            <Clone remote={remote} />
            <h3>Push your first commit</h3>
            <pre>{`git init\ngit add .\ngit commit -m "Initial commit"\ngit branch -M main\ngit remote add origin ${remote}\ngit push -u origin main`}</pre>
          </section>
        </Frame>
      </Shell>
    );
  const { revision } = data;
  let body: ReactNode;
  if (section === "commits") {
    const history = await readOutcome(reads.history(request, revision, cursor));
    body = (
      <>
        <h2>First-parent history</h2>
        <p className="muted">
          50 commits per page · pinned at <code>{revision}</code>
        </p>
        {history.ok ? (
          <>
            <div className="bordered-list">
              {history.value.result.commits.map((commit) => (
                <div className="commit-row" key={commit.hash}>
                  <GitCommitHorizontal size={16} />
                  <div>
                    <Link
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
                href={browserUrl(base, "commits", path, revision, {
                  cursor: history.value.result.next,
                })}
              >
                Older commits
              </Link>
            ) : (
              <p className="muted">End of first-parent history.</p>
            )}
          </>
        ) : (
          <Notice error={history.error} retry={link(revision)} />
        )}
      </>
    );
  } else
    body = (
      <>
        <div className="latest-commit">
          <GitCommitHorizontal size={15} />
          <Link href={browserUrl(base, "commit", path, revision, { commit: revision })}>
            {data.commit.message.split("\n")[0]}
          </Link>
          <code className="latest-hash">{revision.slice(0, 7)}</code>
        </div>
        <Content
          content={data.content}
          base={base}
          revision={revision}
          path={path}
          retry={link(revision)}
        />
      </>
    );
  return (
    <Shell>
      <Frame
        repository={data.repository}
        base={base}
        revision={revision}
        path={path}
        section={section}
      >
        <div className="code-toolbar">
          <details className="branch-picker">
            <summary>
              <GitBranch size={15} />
              {data.selectedBranch ?? revision.slice(0, 7)}
              <ChevronDown size={13} />
            </summary>
            <div
              className="popover"
              style={{
                maxHeight: "min(60vh, 420px)",
                maxWidth: "min(80vw, 420px)",
                overflow: "auto",
              }}
            >
              <p>Switch branches</p>
              {data.branches.map((branch) => (
                <Link
                  key={branch.name}
                  className={branch.name === data.selectedBranch ? "current" : undefined}
                  href={browserUrl(
                    base,
                    section === "commits" ? "commits" : "tree",
                    path,
                    undefined,
                    { branch: branch.name },
                  )}
                >
                  <GitBranch size={14} />
                  {branch.name}
                </Link>
              ))}
            </div>
          </details>
          <Link className="branch-count" href={browserUrl(base, "branches", path, revision)}>
            {data.branches.length} branches
          </Link>
          <Clone remote={remote} />
        </div>
        {body}
      </Frame>
    </Shell>
  );
}
