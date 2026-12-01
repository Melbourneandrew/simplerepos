export const diagramLimits = {
  attempts: 8,
  input: 16384,
  nodes: 64,
  edges: 96,
  output: 131072,
} as const;
export type DiagramBudget = {
  attempts: number;
  input: number;
  nodes: number;
  edges: number;
  output: number;
};
export const newDiagramBudget = (): DiagramBudget => ({
  attempts: 0,
  input: 0,
  nodes: 0,
  edges: 0,
  output: 0,
});

// This is a conservative admission grammar, NOT a replacement Markdown/Mermaid parser.
// It excludes config, CSS, links, HTML, nested subgraphs and ambiguous ignored statements.
const id = "[A-Za-z][A-Za-z0-9_]{0,39}";
const quoted = '"[^"<>\\\\\\r\\n]{1,240}"';
const node = `${id}(?:\\[(?:${quoted}|[^\\[\\]"<>\\\\\\r\\n]{1,120})\\]|\\((?:${quoted}|[^()"<>\\\\\\r\\n]{1,120})\\)|\\{(?:${quoted}|[^{}"<>\\\\\\r\\n]{1,120})\\})?`;
const edge = '(?:-->|---|-\\.->|==>)(?:\\s*\\|(?:"[^"|<>\\r\\n]{1,160}"|[^|"<>\\r\\n]{1,160})\\|)?';
const flowLine = new RegExp(`^${node}(?:\\s*${edge}\\s*${node})*;?$`);
export const declaration = new RegExp(
  `^(?:participant|actor)\\s+(${id})(?:\\s+as\\s+[^<>\\r\\n]{1,120})?$`,
);
export const message = new RegExp(
  `^(${id})\\s*(?:-->>|->>|-->|->|--x|-x)\\s*(${id})\\s*:\\s*[^<>\\r\\n]{1,160}$`,
);

export function admitDiagram(source: string, budget: DiagramBudget): string | undefined {
  if (++budget.attempts > diagramLimits.attempts || source.length > 4096) return;
  const bytes = new TextEncoder().encode(source).length;
  budget.input += bytes;
  if (bytes > 4096 || budget.input > diagramLimits.input) return;
  // No control characters except newlines/tab; no directives or escapes.
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject control characters in untrusted diagrams
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\\]/.test(source) || source.includes("%%{")) return;
  const lines = source
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("%%"));
  if (lines.length < 2 || lines.length > 49 || lines.some((s) => s.length > 512)) return;
  if (/^(?:flowchart|graph) (?:TD|TB|LR|RL|BT)$/i.test(lines[0])) {
    if (!lines.slice(1).every((s) => flowLine.test(s))) return;
  } else if (lines[0] === "sequenceDiagram") {
    if (!lines.slice(1).every((s) => declaration.test(s) || message.test(s))) return;
  } else return;
  return lines.map((s) => (s.endsWith(";") ? s.slice(0, -1) : s)).join("\n");
}
