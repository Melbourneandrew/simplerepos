import { useId } from "react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { markdownUrl } from "../browser/urls";
import { admitDiagram, newDiagramBudget } from "./diagram-budget";
import { MermaidBlock } from "./mermaid-block";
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
  const prefix = `md-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const budget = newDiagramBudget();
  // Same 512 KiB ceiling as repository text previews; parse Markdown exactly once.
  if (text.length > 524288 || new TextEncoder().encode(text).length > 524288)
    return (
      <pre>
        <code>{text}</code>
      </pre>
    );
  return (
    <Markdown
      skipHtml
      remarkPlugins={[remarkGfm]}
      urlTransform={(url) => markdownUrl(url, base, revision, directory)}
      components={{
        pre: ({ node, children }) => {
          const fallback = <pre>{children}</pre>;
          const code = node?.children[0];
          if (
            node?.children.length !== 1 ||
            code?.type !== "element" ||
            code.tagName !== "code" ||
            !Array.isArray(code.properties.className) ||
            !code.properties.className.includes("language-mermaid") ||
            code.children.some((child) => child.type !== "text")
          )
            return fallback;
          const source = code.children
            .map((child) => (child.type === "text" ? child.value : ""))
            .join("");
          const admitted = admitDiagram(source, budget);
          return admitted ? (
            <MermaidBlock
              source={admitted}
              original={source}
              budget={budget}
              prefix={`${prefix}-${budget.attempts}`}
              fallback={fallback}
            />
          ) : (
            fallback
          );
        },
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
