import Link from "next/link";
import { Shell } from "@/modules/layout/shell";
export default function NotFound() {
  return (
    <Shell>
      <div className="empty-state">
        <h1>Unavailable</h1>
        <p>This page is unavailable or you do not have access.</p>
        <Link prefetch={false} href="/">
          Back to repositories
        </Link>
      </div>
    </Shell>
  );
}
