import type { ReactNode } from "react";
import type { DiagramBudget } from "./diagram-budget";

/** Async server component: no browser library, network, logging or content cache. */
export async function MermaidBlock({
  source,
  original,
  budget,
  prefix,
  fallback,
}: {
  source: string;
  original: string;
  budget: DiagramBudget;
  prefix: string;
  fallback: ReactNode;
}) {
  try {
    const { renderAdmittedDiagram } = await import("../server/diagram");
    const svg = await renderAdmittedDiagram(source, budget, prefix);
    if (!svg) return fallback;
    return (
      <figure className="mermaid-diagram">
        {/* biome-ignore lint/a11y/noNoninteractiveTabindex: keyboard users must be able to scroll a wide diagram. */}
        <section className="diagram-viewport" aria-label="Mermaid diagram" tabIndex={0}>
          {svg}
        </section>
        <details>
          <summary>Diagram source</summary>
          <pre>
            <code>{original}</code>
          </pre>
        </details>
      </figure>
    );
  } catch {
    return fallback;
  }
}
