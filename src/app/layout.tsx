import "./globals.css";
import { siteMetadata } from "@/modules/layout/metadata";
export const metadata = siteMetadata;
export const dynamic = "force-dynamic";
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>{children}</body>
    </html>
  );
}
