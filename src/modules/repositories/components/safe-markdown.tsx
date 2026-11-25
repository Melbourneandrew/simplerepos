import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { markdownUrl } from "../browser/urls";
export function SafeMarkdown({
  text,
  base,
  revision,
  directory = [],
}: {
  text: string;
  base: string;
  revision: string;
  directory?: readonly string[];
}) {
  return (
    <Markdown
      skipHtml
      remarkPlugins={[remarkGfm]}
      urlTransform={(url) => markdownUrl(url, base, revision, directory)}
      components={{
        img: ({ alt }) => <span>[Image omitted{alt ? `: ${alt}` : ""}]</span>,
        a: ({ href, children }) =>
          href ? (
            <a href={href} rel="noreferrer noopener">
              {children}
            </a>
          ) : (
            <span>{children}</span>
          ),
      }}
    >
      {text}
    </Markdown>
  );
}
