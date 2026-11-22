import {
  BookOpen,
  ChevronDown,
  Code2,
  CornerUpLeft,
  File,
  Folder,
  GitBranch,
  GitCommitHorizontal,
  Globe,
  LockKeyhole,
} from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { Shell } from "@/modules/layout/shell";
import { branches, commits, content, files } from "@/modules/repositories/data/fixtures";
import { repositories } from "@/modules/repositories/server/queries";
import { Badge } from "@/modules/shared/ui/badge";

type Props = {
  params: Promise<{ username: string; repo: string; view?: string[] }>;
  searchParams: Promise<{ ref?: string }>;
};
export async function RepositoryPage({ params, searchParams }: Props) {
  const { username, repo: name, view = [] } = await params;
  const { ref = "main" } = await searchParams;
  const repo = (await repositories()).find((r) => r.owner === username && r.name === name);
  if (!repo) notFound();
  const base = `/${username}/${name}`;
  const section = view[0] || "code";
  const path = view.slice(1).join("/");
  if (
    !["code", "tree", "blob", "branches", "commits", "commit"].includes(section) ||
    !branches.includes(ref)
  )
    notFound();
  const query = `?ref=${encodeURIComponent(ref)}`;
  const entries = files[path];
  const source = content(path, name);
  if ((section === "tree" && !entries) || (section === "blob" && source === undefined)) notFound();
  const selectedCommit = section === "commit" ? commits.find((c) => c.hash === view[1]) : undefined;
  if (section === "commit" && !selectedCommit) notFound();
  return (
    <Shell>
      <section className="repo-heading">
        <div className="repo-owner">
          <Link href={`/${username}`}>{username}</Link>
          <span>/</span>
          <h1>
            <Link href={base}>{name}</Link>
          </h1>
          <Badge variant="outline">
            {repo.visibility === "private" ? <LockKeyhole size={11} /> : <Globe size={11} />}{" "}
            {repo.visibility}
          </Badge>
        </div>
        <p>{repo.description}</p>
      </section>
      <nav className="repo-tabs" aria-label="Repository navigation">
        <Link
          className={["code", "tree", "blob"].includes(section) ? "selected" : ""}
          href={`${base}${query}`}
        >
          <Code2 size={16} />
          Code
        </Link>
        <Link
          className={section === "commits" || section === "commit" ? "selected" : ""}
          href={`${base}/commits${query}`}
        >
          <GitCommitHorizontal size={16} />
          Commits <span>{repo.empty ? 0 : 5}</span>
        </Link>
        <Link
          className={section === "branches" ? "selected" : ""}
          href={`${base}/branches${query}`}
        >
          <GitBranch size={15} />
          Branches <span>{repo.empty ? 0 : 3}</span>
        </Link>
      </nav>
      {repo.empty ? (
        <section className="empty-repo">
          <h2>A fresh start.</h2>
          <p>This repository is ready for its first commit.</p>
          <div className="notice">
            Preview only. Repository storage and Git push are not connected yet.
          </div>
          <h3>When your remote is connected</h3>
          <pre>{`git init\ngit add .\ngit commit -m "Initial commit"\ngit remote add origin https://git.example.com/${username}/${name}.git\ngit push -u origin main`}</pre>
        </section>
      ) : section === "branches" ? (
        <>
          <div className="section-title">
            <h2>Branches</h2>
            <span className="muted">3 branches</span>
          </div>
          <div className="bordered-list">
            {branches.map((branch, i) => (
              <div className="branch-row" key={branch}>
                <GitBranch size={16} />
                <Link href={`${base}?ref=${encodeURIComponent(branch)}`}>{branch}</Link>
                {!i ? <Badge variant="secondary">default</Badge> : null}
                <span className="row-tail">{i ? "yesterday" : "2 hours ago"}</span>
              </div>
            ))}
          </div>
        </>
      ) : section === "commits" || section === "commit" ? (
        <>
          <div className="section-title">
            <h2>{selectedCommit ? "Commit details" : "Commit history"}</h2>
            <span className="muted">
              <GitBranch size={14} /> {ref}
            </span>
          </div>
          {ref !== "main" ? (
            <p className="notice">
              Branch navigation preview. History currently uses the same sample commits on each
              branch.
            </p>
          ) : null}
          <div className="bordered-list">
            {(selectedCommit ? [selectedCommit] : commits).map((commit) => (
              <div className="commit-row" key={commit.hash}>
                <GitCommitHorizontal size={17} />
                <div>
                  <Link className="commit-message" href={`${base}/commit/${commit.hash}${query}`}>
                    {commit.message}
                  </Link>
                  <p>
                    <span className="small-avatar">a</span> {commit.author}{" "}
                    <span className="muted">committed {commit.date}</span>
                  </p>
                </div>
                <Link className="hash" href={`${base}/commit/${commit.hash}${query}`}>
                  {commit.hash}
                </Link>
              </div>
            ))}
          </div>
          {selectedCommit ? (
            <div className="notice">
              Sample commit metadata. File diffs will be available once Artifacts is connected.
            </div>
          ) : null}
        </>
      ) : (
        <>
          <div className="code-toolbar">
            <details className="branch-picker">
              <summary>
                <GitBranch size={15} />
                {ref}
                <ChevronDown size={13} />
              </summary>
              <div className="popover">
                <p>Switch branches</p>
                {branches.map((branch) => (
                  <Link
                    key={branch}
                    href={`${base}?ref=${encodeURIComponent(branch)}`}
                    className={branch === ref ? "current" : ""}
                  >
                    <GitBranch size={14} />
                    {branch}
                  </Link>
                ))}
              </div>
            </details>
            <Link className="branch-count" href={`${base}/branches${query}`}>
              3 branches
            </Link>
            <details className="clone-picker">
              <summary>
                <Code2 size={15} />
                Clone
                <ChevronDown size={13} />
              </summary>
              <div className="popover clone-popover">
                <h3>Clone with HTTPS</h3>
                <p className="muted">Remote URL preview</p>
                <code>{`https://git.example.com/${username}/${name}.git`}</code>
                <p className="muted">
                  Git transport will be connected to Cloudflare Artifacts. This preview URL is not a
                  live remote.
                </p>
              </div>
            </details>
          </div>
          {ref !== "main" ? (
            <p className="notice">
              Viewing {ref}. File contents are shared sample data in this prototype.
            </p>
          ) : null}
          {path ? (
            <div className="file-breadcrumb">
              <Link href={base + query}>{name}</Link>
              {path.split("/").map((part, i, parts) => (
                <span key={parts.slice(0, i + 1).join("/")}>
                  {" "}
                  /{" "}
                  {i < parts.length - 1 ? (
                    <Link href={`${base}/tree/${parts.slice(0, i + 1).join("/")}${query}`}>
                      {part}
                    </Link>
                  ) : (
                    <strong>{part}</strong>
                  )}
                </span>
              ))}
            </div>
          ) : null}
          <div className="file-panel">
            <div className="latest-commit">
              <span className="small-avatar">a</span>
              <strong>andrew</strong>
              <Link href={`${base}/commit/${commits[0].hash}${query}`}>Keep things simple</Link>
              <span className="latest-date">2 hours ago</span>
              <Link className="latest-hash" href={`${base}/commits${query}`}>
                <GitCommitHorizontal size={14} />
                <span>a41e8d2</span>
              </Link>
            </div>
            {section === "blob" ? (
              <>
                <div className="file-info">
                  <File size={14} />
                  {(source ?? "").split("\n").length} lines <span>·</span>{" "}
                  {new TextEncoder().encode(source).length} bytes{" "}
                  <a href={`${base}/raw?path=${encodeURIComponent(path)}`} className="row-tail">
                    Raw
                  </a>
                </div>
                <pre className="source-code">
                  <code>
                    {(source ?? "").split("\n").map((line, i) => (
                      // biome-ignore lint/suspicious/noArrayIndexKey: Immutable source line positions are their identity.
                      <span className="source-line" key={i}>
                        <span className="line-number" aria-hidden="true">
                          {i + 1}
                        </span>
                        <span>{line || " "}</span>
                      </span>
                    ))}
                  </code>
                </pre>
              </>
            ) : (
              <table className="file-table">
                <caption className="sr-only">Repository files on {ref}</caption>
                <thead className="sr-only">
                  <tr>
                    <th>Name</th>
                    <th>Last commit</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {path ? (
                    <tr>
                      <td colSpan={3}>
                        <Link
                          href={
                            path.includes("/")
                              ? `${base}/tree/${path.split("/").slice(0, -1).join("/")}${query}`
                              : base + query
                          }
                        >
                          <CornerUpLeft size={16} />
                          ..
                        </Link>
                      </td>
                    </tr>
                  ) : null}
                  {(entries || files[""]).map((entry) => (
                    <tr key={entry.name}>
                      <td>
                        <Link
                          href={`${base}/${entry.kind === "directory" ? "tree" : "blob"}/${[path, entry.name].filter(Boolean).join("/")}${query}`}
                        >
                          {entry.kind === "directory" ? (
                            <Folder size={16} className="folder-icon" />
                          ) : (
                            <File size={16} />
                          )}{" "}
                          {entry.name}
                        </Link>
                      </td>
                      <td>{entry.message}</td>
                      <td>{entry.date}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          {section !== "blob" && !path ? (
            <section className="readme-panel">
              <div className="readme-label">
                <BookOpen size={15} /> README.md
              </div>
              <article className="readme">
                <Markdown remarkPlugins={[remarkGfm]}>{content("README.md", name) ?? ""}</Markdown>
              </article>
            </section>
          ) : null}
        </>
      )}
    </Shell>
  );
}
