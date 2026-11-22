import { ArrowUpRight, Globe, LockKeyhole, Plus } from "lucide-react";
import Link from "next/link";
import type { Repo } from "@/modules/repositories/domain/repository";
import { Badge } from "@/modules/shared/ui/badge";
import { Button } from "@/modules/shared/ui/button";
import { Input } from "@/modules/shared/ui/input";
export function RepoList({
  repos,
  username,
  query = "",
}: {
  repos: Repo[];
  username?: string;
  query?: string;
}) {
  return (
    <>
      <section className="page-heading">
        <div>
          {username ? <p className="eyebrow">@{username}</p> : null}
          <h1>
            Repositories<span className="heading-count">{repos.length}</span>
          </h1>
          <p className="subheading">Your code, with a little room to breathe.</p>
        </div>
        <Button asChild className="light-button">
          <Link href="/new">
            <Plus size={15} />
            New repository
          </Link>
        </Button>
      </section>
      <form className="repo-search" method="get">
        <Input
          name="q"
          defaultValue={query}
          aria-label="Find a repository"
          placeholder="Find a repository…"
        />
        <Button variant="outline" type="submit">
          Search
        </Button>
      </form>
      <div className="repo-list">
        {repos.length ? (
          repos.map((repo) => (
            <article className="repo-list-item" key={`${repo.owner}/${repo.name}`}>
              <div className="repo-title-row">
                <h2>
                  <Link href={`/${repo.owner}/${repo.name}`}>{repo.name}</Link>
                </h2>
                <Badge variant="outline">
                  {repo.visibility === "private" ? <LockKeyhole size={11} /> : <Globe size={11} />}{" "}
                  {repo.visibility}
                </Badge>
                <Link
                  aria-label={`Open ${repo.name}`}
                  className="repo-open"
                  href={`/${repo.owner}/${repo.name}`}
                >
                  <ArrowUpRight size={17} />
                </Link>
              </div>
              <p>{repo.description || "No description yet."}</p>
              <div className="repo-meta">
                <span>
                  <i className={`language-dot ${repo.language.toLowerCase()}`} />
                  {repo.language}
                </span>
                <span>Updated {repo.updated}</span>
              </div>
            </article>
          ))
        ) : (
          <div className="empty-state">
            <h2>No repositories found.</h2>
            <p>Try another search, or create a home for something new.</p>
          </div>
        )}
      </div>
      <p className="endnote">
        A repository is all you need. Push some code. Write a README. Make something.
      </p>
    </>
  );
}
