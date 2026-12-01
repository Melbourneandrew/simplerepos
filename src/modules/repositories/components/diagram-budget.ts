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

export function flowFacts(lines: string[]) {
  const nodes = new Map<string, { label: string; shape: string }>();
  const edges: { source: string; target: string; label?: string }[] = [];
  const pairs = new Set<string>();
  const canonical = [lines[0]];
  const nodeToken = new RegExp(`^${node}`);
  const edgeToken = new RegExp(`^${edge}`);
  for (const raw of lines.slice(1)) {
    if (
      !flowLine.test(raw) ||
      /^(?:end|subgraph|direction|classDef|class|style|click|linkStyle)\b/.test(raw)
    )
      return;
    let rest = raw.replace(/;$/, ""),
      previous: string | undefined;
    const parts: string[] = [];
    while (rest) {
      const token = nodeToken.exec(rest)?.[0];
      if (!token) return;
      const name = new RegExp(`^${id}`).exec(token)?.[0];
      if (!name) return;
      const spec = token.slice(name.length),
        open = spec[0],
        close = spec.at(-1);
      let label = spec ? spec.slice(1, -1) : name;
      if (label.startsWith('"') && label.endsWith('"')) label = label.slice(1, -1);
      // The pinned parser cannot retain closing delimiters inside quoted labels.
      // Treat these as unsupported rather than render truncated text.
      if (spec && close && label.includes(close)) return;
      if (spec || !nodes.has(name))
        nodes.set(name, {
          label,
          shape: open === "(" ? "rounded" : open === "{" ? "diamond" : "rectangle",
        });
      parts.push(spec ? `${name}${open}${label}${close}` : name);
      rest = rest.slice(token.length).trim();
      if (previous !== undefined) {
        const last = edges.at(-1);
        if (!last) return;
        last.target = name;
        const pair = `${previous}:${name}`;
        // Dagre's non-multigraph layout drops parallel edges; fail closed.
        if (pairs.has(pair) || previous === name) return;
        pairs.add(pair);
      }
      if (!rest) break;
      const arrow = edgeToken.exec(rest)?.[0];
      if (!arrow) return;
      const op = /^(-->|---|-\.->|==>)/.exec(arrow)?.[0];
      if (!op) return;
      const pipe = arrow.indexOf("|");
      let edgeLabel = pipe < 0 ? undefined : arrow.slice(pipe + 1, -1).trim();
      if (edgeLabel?.startsWith('"') && edgeLabel.endsWith('"')) edgeLabel = edgeLabel.slice(1, -1);
      parts.push(op + (edgeLabel ? `|${edgeLabel}|` : ""));
      edges.push({ source: name, target: "", label: edgeLabel });
      previous = name;
      rest = rest.slice(arrow.length).trim();
      if (!rest) return;
    }
    canonical.push(parts.join(" "));
  }
  return { source: canonical.join("\n"), nodes, edges };
}

function normalizeSequence(lines: string[]) {
  const actors = new Map<string, { id: string; label: string; kind: string }>();
  const declared = new Set<string>();
  const messages: string[] = [];
  const actor = (name: string) => {
    let a = actors.get(name);
    if (!a) {
      a = { id: `P${actors.size}`, label: name, kind: "participant" };
      actors.set(name, a);
    }
    return a;
  };
  for (const line of lines.slice(1)) {
    const d = declaration.exec(line),
      m = message.exec(line);
    if (d) {
      if (declared.has(d[1])) return;
      declared.add(d[1]);
      const a = actor(d[1]);
      a.label =
        line
          .split(/\s+as\s+/)
          .slice(1)
          .join(" as ") || d[1];
      a.kind = line.startsWith("actor ") ? "actor" : "participant";
    } else if (m) {
      const from = actor(m[1]),
        to = actor(m[2]);
      const operator = line
        .slice(m[1].length)
        .trim()
        .match(/^(-->>|->>|-->|->|--x|-x)/)?.[0];
      messages.push(`${from.id}${operator}${to.id}: ${line.slice(line.indexOf(":") + 1).trim()}`);
    } else return;
  }
  if (actors.size > 8 || messages.length > 24) return;
  return [
    "sequenceDiagram",
    ...[...actors.values()].map((a) => `${a.kind} ${a.id} as ${a.label}`),
    ...messages,
  ].join("\n");
}

export function admitDiagram(source: string, budget: DiagramBudget): string | undefined {
  if (++budget.attempts > diagramLimits.attempts || source.length > 4096) return;
  const bytes = new TextEncoder().encode(source).length;
  budget.input += bytes;
  if (bytes > 4096 || budget.input > diagramLimits.input) return;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: reject controls in untrusted diagrams
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\\]/.test(source) || source.includes("%%{")) return;
  const lines = source
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter((s) => s && !s.startsWith("%%"));
  if (lines.length < 2 || lines.length > 49 || lines.some((s) => s.length > 512)) return;
  const normalized = /^(?:flowchart|graph) (?:TD|TB|LR|RL|BT)$/i.test(lines[0])
    ? flowFacts(lines)?.source
    : lines[0] === "sequenceDiagram"
      ? normalizeSequence(lines)
      : undefined;
  if (!normalized || new TextEncoder().encode(normalized).length > 4096) return;
  return normalized;
}
