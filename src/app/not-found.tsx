import Link from "next/link";
import { Shell } from "@/modules/layout/shell";
export default function NotFound() {
  return (
    <Shell>
      <div className="empty-state">
        <p className="eyebrow">404</p>
        <h1>Nothing here, yet.</h1>
        <p>This repository, branch, or file could not be found.</p>
        <Link href="/">Back to repositories</Link>
      </div>
    </Shell>
  );
}
