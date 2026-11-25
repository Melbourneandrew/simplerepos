import type { Metadata } from "next";

const origin = "https://simplerepos.melbourneandrew.com";
const image = {
  url: `${origin}/remote-origin.png`,
  width: 1200,
  height: 630,
  alt: "Simple Repos — public and private Git hosting",
};
/** The approved image contains future branding; functional URLs stay first-party. */
export const siteMetadata: Metadata = {
  metadataBase: new URL(origin),
  title: { default: "Simple Repos", template: "%s · Simple Repos" },
  description: "Simple Git repository hosting. Code, branches, commits, and nothing extra.",
  robots: { index: false, follow: false },
  openGraph: {
    type: "website",
    siteName: "Simple Repos",
    title: "Simple Repos",
    description: "Public and private Git hosting.",
    url: origin,
    images: [image],
  },
  twitter: {
    card: "summary_large_image",
    title: "Simple Repos",
    description: "Public and private Git hosting.",
    images: [image],
  },
};
