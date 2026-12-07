import Link from "next/link";

type DirectoryRepository = {
  owner: string;
  name: string;
  visibility: "public" | "private";
  description: string;
  createdAt: string;
};

// D1 stores UTC creation timestamps, not repository update or push times.
function creationDate(value: string) {
  const day = /^(\d{4}-\d{2}-\d{2})(?:$|[ T])/.exec(value)?.[1];
  if (!day) return undefined;
  const date = new Date(`${day}T00:00:00Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return undefined;
  return {
    day,
    label: new Intl.DateTimeFormat("en", {
      month: "short",
      day: "numeric",
      year: "numeric",
      timeZone: "UTC",
    }).format(date),
  };
}

export function DirectoryRow({ repository }: { repository: DirectoryRepository }) {
  const { owner, name, visibility, description, createdAt } = repository;
  const created = creationDate(createdAt);
  return (
    <article className="repo-row">
      <div className="repo-row-heading">
        <h2>
          <Link prefetch={false} className="repo-row-title" href={`/${owner}/${name}`}>
            {name}
          </Link>
        </h2>
        <span className="repo-row-visibility">
          {visibility === "private" ? "Private" : "Public"}
        </span>
      </div>
      {description ? <p className="repo-row-description">{description}</p> : null}
      <div className="repo-row-metadata">
        <span>
          Owner{" "}
          <Link prefetch={false} href={`/${owner}`}>
            {owner}
          </Link>
        </span>
        {created ? (
          <span>
            Created <time dateTime={created.day}>{created.label}</time>
          </span>
        ) : null}
      </div>
    </article>
  );
}
