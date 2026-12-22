import { Suspense } from "react";
import { NavigationProgress } from "@/modules/layout/navigation-progress";
import "./globals.css";
import { siteMetadata } from "@/modules/layout/metadata";
export const metadata = siteMetadata;
export const dynamic = "force-dynamic";
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className="dark">
      <body>
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
