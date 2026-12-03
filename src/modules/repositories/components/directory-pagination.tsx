import { ChevronLeft, ChevronRight } from "lucide-react";

/** Native server navigation. At the 100-repository / 50-row bound, Previous is page one. */
export function DirectoryPagination({
  previousHref,
  nextHref,
}: {
  previousHref?: string;
  nextHref?: string;
}) {
  if (!previousHref && !nextHref) return null;
  const previous = (
    <>
      <ChevronLeft size={16} aria-hidden="true" focusable="false" />
      Previous
    </>
  );
  const next = (
    <>
      Next
      <ChevronRight size={16} aria-hidden="true" focusable="false" />
    </>
  );
  return (
    <nav className="directory-pagination" aria-label="Pagination">
      {previousHref ? (
        <a href={previousHref} aria-label="Previous page" rel="prev">
          {previous}
        </a>
      ) : (
        <span aria-disabled="true">{previous}</span>
      )}
      {nextHref ? (
        <a href={nextHref} aria-label="Next page" rel="next">
          {next}
        </a>
      ) : (
        <span aria-disabled="true">{next}</span>
      )}
    </nav>
  );
}
