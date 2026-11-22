import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = {
  title: { default: "SimpleRepos — a home for your code", template: "%s · SimpleRepos" },
  description: "Simple Git repository hosting. Code, branches, commits, and nothing extra.",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>{children}</body>
    </html>
  );
}
