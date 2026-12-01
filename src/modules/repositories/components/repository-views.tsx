import {
  BookOpen,
  ChevronDown,
  Code2,
  File,
  Folder,
  GitBranch,
  GitCommitHorizontal,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Badge } from "@/modules/shared/ui/badge";
import { type Failure, failureMessage } from "../browser/outcome";
import { browserUrl, rawUrl, type Section } from "../browser/urls";
import type { RepositoryContent } from "../server/content";
import { SafeMarkdown } from "./safe-markdown";

type Branch = { name: string; hash: string };
type Repository = {
  owner: string;
  name: string;
  description: string;
  visibility: "private" | "public";
  defaultBranch: string | null;
};
function Notice({ error, retry, root }: { error: Failure; retry: string; root?: string }) {
  return (
    <section className="notice" role="status">
      <p>{failureMessage(error)}</p>
      <a href={retry}>Retry this view</a>
      {root ? (
        <>
          {" "}
          · <a href={root}>Selected revision’s root</a>
        </>
      ) : null}
    </section>
  );
}
function Frame({
  repository,
  base,
  revision,
  path,
  section,
  children,
}: {
  repository: Repository;
  base: string;
  revision?: string;
  path: string[];
  section: Section;
  children: ReactNode;
}) {
  return (
    <>
      <section className="repo-heading">
        <div className="repo-owner">
          <Link href={`/${encodeURIComponent(repository.owner)}`}>{repository.owner}</Link>
          <span>/</span>
          <h1>
            <Link href={browserUrl(base, "code", [], revision)}>{repository.name}</Link>
          </h1>
          <Badge variant="outline">{repository.visibility}</Badge>
        </div>
        <p>{repository.description}</p>
      </section>
      <nav className="repo-tabs" aria-label="Repository navigation">
        {(
          [
            ["code", "Code", Code2],
            ["commits", "Commits", GitCommitHorizontal],
            ["branches", "Branches", GitBranch],
          ] as const
        ).map(([tab, label, Icon]) => (
          <Link
            key={tab}
            className={
              tab === section ||
              (tab === "code" && ["tree", "blob"].includes(section)) ||
              (tab === "commits" && section === "commit")
                ? "selected"
                : undefined
            }
            href={browserUrl(base, tab, path, revision)}
          >
            <Icon size={15} />
            {label}
          </Link>
        ))}
      </nav>
      {children}
    </>
  );
}
function Branches({
  branches,
  selected,
  base,
  section,
  path,
}: {
  branches: Branch[];
  selected?: string | null;
  base: string;
  section: Section;
  path: string[];
}) {
  return (
    <div className="bordered-list">
      {branches.map((branch) => (
        <div className="branch-row" key={branch.name}>
          <GitBranch size={15} />
          <Link
            href={browserUrl(base, section === "commits" ? "commits" : "tree", path, undefined, {
              branch: branch.name,
            })}
          >
            {branch.name}
          </Link>
          {selected === branch.name ? <Badge variant="secondary">selected</Badge> : null}
          <code className="row-tail">{branch.hash.slice(0, 7)}</code>
        </div>
      ))}
    </div>
  );
}
function Clone({ remote }: { remote: string }) {
  return (
    <details className="clone-picker">
      <summary>
        <Code2 size={15} /> Clone <ChevronDown size={13} />
      </summary>
      <div className="popover clone-popover">
        <h3>Clone with HTTPS</h3>
        <code>{remote}</code>
        <p className="muted">Private reads and all pushes require your Git credential.</p>
      </div>
    </details>
  );
}
function Content({
  content,
  base,
  revision,
  path,
  retry,
}: {
  content: RepositoryContent;
  base: string;
  revision: string;
  path: string[];
  retry: string;
}) {
  const root = browserUrl(base, "code", [], revision);
  return (
    <>
      <div className="file-breadcrumb">
        <Link href={root}>Root</Link>
        {path.map((part, i) => (
          <span key={path.slice(0, i + 1).join("/")}>
            {" "}
            / <Link href={browserUrl(base, "tree", path.slice(0, i + 1), revision)}>{part}</Link>
          </span>
        ))}
      </div>
      <div className="file-panel">
        {content.kind === "directory" ? (
          <table className="file-table">
            <caption className="sr-only">Files at {revision}</caption>
            <thead className="sr-only">
              <tr>
                <th>Name</th>
                <th>Type</th>
                <th>Object</th>
              </tr>
            </thead>
            <tbody>
              {path.length ? (
                <tr>
                  <td colSpan={3}>
                    <Link href={browserUrl(base, "tree", path.slice(0, -1), revision)}>..</Link>
                  </td>
                </tr>
              ) : null}
              {content.entries.length === 0 ? (
                <tr>
                  <td colSpan={3}>This directory has no entries.</td>
                </tr>
              ) : (
                content.entries.map((entry) => (
                  <tr key={entry.name}>
                    <td>
                      <Link
                        href={browserUrl(
                          base,
                          entry.type === "tree" ? "tree" : "blob",
                          [...path, entry.name],
                          revision,
                        )}
                      >
                        {entry.type === "tree" ? <Folder size={15} /> : <File size={15} />}
                        {entry.name}
                      </Link>
                    </td>
                    <td>
                      {
                        {
                          tree: "Directory",
                          blob: "File",
                          exec: "Executable file",
                          symlink: "Symbolic link",
                          gitlink: "Submodule",
                        }[entry.type]
                      }
                    </td>
                    <td>
                      <code>{entry.hash.slice(0, 7)}</code>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <>
            <div className="file-info">
              <File size={14} />
              {content.name}
              <span>·</span>
              {content.kind === "file"
                ? `${new TextEncoder().encode(content.text).length} bytes`
                : content.kind === "symlink"
                  ? "Symbolic link (not followed)"
                  : "Submodule (not fetched)"}
              {content.kind === "file" ? (
                <a className="row-tail" href={rawUrl(base, revision, path)}>
                  Raw
                </a>
              ) : null}
            </div>
            {content.kind === "file" && /\.(md|markdown)$/i.test(content.name) ? (
              <>
                <article className="readme prose" aria-label="Markdown preview">
                  <SafeMarkdown
                    text={content.text}
                    base={base}
                    revision={revision}
                    directory={path.slice(0, -1)}
                  />
                </article>
                <details className="markdown-source">
                  <summary>Source</summary>
                  <pre className="source-code">
                    <code>{content.text}</code>
                  </pre>
                </details>
              </>
            ) : (
              <pre className="source-code">
                <code>
                  {content.kind === "file"
                    ? content.text
                    : content.kind === "symlink"
                      ? content.target
                      : content.hash}
                </code>
              </pre>
            )}
          </>
        )}
      </div>
      {content.kind === "directory" && !path.length && content.readme.kind !== "absent" ? (
        <section className="readme-panel">
          <div className="readme-label">
            <BookOpen size={15} />
            {content.readme.name}
          </div>
          <article className="readme prose">
            {content.readme.kind === "failed" ? (
              <Notice error={content.readme.error} retry={retry} />
            ) : content.readme.markdown ? (
              <SafeMarkdown text={content.readme.text} base={base} revision={revision} />
            ) : (
              <pre>{content.readme.text}</pre>
            )}
          </article>
        </section>
      ) : null}
    </>
  );
}

export { Branches, Clone, Content, Frame, Notice };
