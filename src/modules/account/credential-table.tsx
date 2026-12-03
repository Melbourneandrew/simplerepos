import type { GitCredentialMetadata } from "../git/credentials";
import { Badge } from "../shared/ui/badge";
import { CredentialId } from "./credential-id";

/** Distinguishable within the displayed list, even with shared UUID prefixes/suffixes. */
export function shortCredentialIds(ids: readonly string[]) {
  return new Map(
    ids.map((id) => {
      let length = 8;
      const short = (value: string) =>
        value.length <= length + 5 ? value : `${value.slice(0, length)}…${value.slice(-4)}`;
      while (ids.some((other) => other !== id && short(other) === short(id))) length++;
      return [id, short(id)];
    }),
  );
}
export function utcCredentialDate(value: string | number) {
  const sql = typeof value === "string" && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(value);
  if (
    typeof value === "string" &&
    !sql &&
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  )
    return undefined;
  const normalized = sql ? `${String(value).replace(" ", "T")}Z` : value;
  const date = new Date(normalized);
  if (!Number.isFinite(date.getTime())) return undefined;
  const iso = date.toISOString();
  return sql && iso.slice(0, 19) !== String(normalized).slice(0, 19) ? undefined : iso;
}
function UtcDate({ value, label }: { value: string | number; label: string }) {
  const iso = utcCredentialDate(value);
  if (!iso) return <span>Unavailable</span>;
  const precise = `${iso.replace("T", " ").replace("Z", " UTC")}`;
  return (
    <details className="credential-date" name="credential-date-precision">
      <summary aria-label={`${label}: ${precise}. Activate to keep the precise timestamp visible.`}>
        <time dateTime={iso}>{iso.slice(0, 10)}</time>
        <span className="credential-date-precision" aria-hidden="true">
          {label}: {precise}
        </span>
      </summary>
    </details>
  );
}
export function CredentialTable({
  credentials,
  now,
  revokeAction,
}: {
  credentials: readonly GitCredentialMetadata[];
  now: number;
  revokeAction: (data: FormData) => void | Promise<void>;
}) {
  const short = shortCredentialIds(credentials.map((c) => c.id));
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard access to horizontal table scrolling on narrow screens.
    <section className="account-table-scroll" aria-label="Git credentials table" tabIndex={0}>
      <table className="account-table">
        <caption className="sr-only">
          Git credentials. Copy buttons copy full IDs, not tokens. Dates are UTC; hover, focus or
          tap a date for its precise timestamp.
        </caption>
        <thead>
          <tr>
            <th scope="col">Credential ID</th>
            <th scope="col">Issued (UTC)</th>
            <th scope="col">Expires (UTC)</th>
            <th scope="col">Status</th>
            <th scope="col">Action</th>
          </tr>
        </thead>
        <tbody>
          {credentials.map((c) => {
            const active = c.revokedAt === null && c.expiresAt > now;
            const status = c.revokedAt !== null ? "Revoked" : active ? "Active" : "Expired";
            return (
              <tr key={c.id}>
                <th scope="row">
                  <CredentialId id={c.id} shortId={short.get(c.id) ?? c.id} />
                </th>
                <td>
                  <UtcDate value={c.createdAt} label="Issued" />
                </td>
                <td>
                  <UtcDate value={c.expiresAt} label="Expires" />
                </td>
                <td>
                  <Badge
                    variant="outline"
                    className={active ? "credential-active" : "credential-inactive"}
                  >
                    {status}
                  </Badge>
                </td>
                <td>
                  {active ? (
                    <form action={revokeAction}>
                      <input type="hidden" name="credentialId" value={c.id} />
                      <button
                        className="live-button"
                        type="submit"
                        aria-describedby={`credential-${c.id}`}
                      >
                        Revoke
                      </button>
                    </form>
                  ) : (
                    <span className="muted">
                      —<span className="sr-only"> No action available</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}
