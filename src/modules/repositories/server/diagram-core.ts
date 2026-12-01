/** Pure server rendering core. No content cache, logging, DOM, fetch or external fonts. */
import { createElement, type ReactElement, type ReactNode } from "react";
import { SaxesParser } from "saxes";

import {
  type DiagramBudget,
  declaration,
  diagramLimits,
  flowFacts,
  message,
} from "../components/diagram-budget";

const colors: Record<string, string> = {
  "--bg": "#101112",
  "--fg": "#e6e6e3",
  "--_text": "#e6e6e3",
  "--_text-sec": "#c9d0d5",
  "--_text-muted": "#b1b7bb",
  "--_text-faint": "#94979c",
  "--_line": "#94979c",
  "--_arrow": "#b1b7bb",
  "--_node-fill": "#1a1c1e",
  "--_node-stroke": "#94979c",
  "--_group-fill": "#101112",
  "--_group-hdr": "#1a1c1e",
  "--_inner-stroke": "#656b73",
  "--_key-badge": "#242729",
};
const tags = new Set([
  "svg",
  "g",
  "defs",
  "marker",
  "rect",
  "line",
  "polyline",
  "polygon",
  "path",
  "circle",
  "ellipse",
  "text",
  "tspan",
  "title",
  "desc",
]);
const numbers = new Set([
  "x",
  "y",
  "x1",
  "y1",
  "x2",
  "y2",
  "width",
  "height",
  "rx",
  "ry",
  "cx",
  "cy",
  "r",
  "markerWidth",
  "markerHeight",
  "refX",
  "refY",
  "stroke-width",
  "font-size",
  "font-weight",
  "opacity",
  "fill-opacity",
  "stroke-opacity",
]);
const propName = (name: string) => name.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase());

/** Parse as XML, fail closed, and reconstruct React elements. Never inject SVG/HTML strings.
 * Renderer styles are deliberately discarded (including its Google Fonts @imports).
 * Only locally scoped marker references and fixed colors survive. */
export function safeDiagramSvg(svg: string, prefix: string): ReactElement {
  if (
    svg.length > 65536 ||
    new TextEncoder().encode(svg).length > 65536 ||
    !/^md-[a-zA-Z0-9_-]+$/.test(prefix)
  )
    throw Error("svg_limit");
  const parser = new SaxesParser({ xmlns: false });
  const stack: { tag: string; props: Record<string, unknown>; children: ReactNode[] }[] = [];
  const ids = new Set<string>(),
    references: string[] = [];
  let root: ReactElement | undefined,
    ignoredStyle = false,
    count = 0;
  parser.on("doctype", () => {
    throw Error("doctype");
  });
  parser.on("processinginstruction", () => {
    throw Error("instruction");
  });
  parser.on("xmldecl", () => {
    throw Error("declaration");
  });
  parser.on("cdata", () => {
    throw Error("cdata");
  });
  parser.on("opentag", (tag) => {
    if (++count > 1024 || stack.length > 16 || root) throw Error("svg_limit");
    if (tag.name === "style" && stack.length === 1 && !ignoredStyle) {
      ignoredStyle = true;
      return;
    }
    if (
      ignoredStyle ||
      !tags.has(tag.name) ||
      (stack.length === 0 && tag.name !== "svg") ||
      (stack.length > 0 && tag.name === "svg")
    )
      throw Error("svg_element");
    const props: Record<string, unknown> = { key: count };
    for (const [name, value] of Object.entries(tag.attributes)) {
      if (typeof value !== "string") throw Error("svg_attribute");
      if (name === "style" || name === "class") continue;
      if (name === "xmlns" && value === "http://www.w3.org/2000/svg") continue;
      if (name === "id") {
        if (!/^[A-Za-z][\w-]{0,60}$/.test(value) || ids.has(value)) throw Error("svg_id");
        ids.add(value);
        props.id = `${prefix}-${value}`;
      } else if (name === "marker-end" || name === "marker-start") {
        const ref = /^url\(#([A-Za-z][\w-]{0,60})\)$/.exec(value)?.[1];
        if (!ref) throw Error("svg_reference");
        references.push(ref);
        props[propName(name)] = `url(#${prefix}-${ref})`;
      } else if (name === "fill" || name === "stroke") {
        const color = colors[/^var\((--[\w-]+)\)$/.exec(value)?.[1] ?? ""];
        if (!color && !/^(?:none|#[0-9a-fA-F]{3,8})$/.test(value)) throw Error("svg_color");
        props[name] = color ?? value;
      } else if (numbers.has(name)) {
        if (!/^-?\d+(?:\.\d+)?$/.test(value) || Math.abs(Number(value)) > 4096)
          throw Error("svg_number");
        props[propName(name)] = value;
      } else if (name === "viewBox") {
        const vals = value.trim().split(/\s+/).map(Number);
        if (
          vals.length !== 4 ||
          vals.some((n) => !Number.isFinite(n)) ||
          vals[0] !== 0 ||
          vals[1] !== 0 ||
          vals[2] <= 0 ||
          vals[3] <= 0 ||
          vals[2] > 2400 ||
          vals[3] > 2400
        )
          throw Error("svg_size");
        props.viewBox = value;
      } else if (name === "points" || name === "d") {
        if (value.length > 8192 || !/^[\d\s.,+eE\-MLHVCSQTAZmlhvcsqtaz]+$/.test(value))
          throw Error("svg_path");
        props[name] = value;
      } else if (name === "dy" || name === "dx") {
        if (!/^-?\d+(?:\.\d+)?(?:em)?$/.test(value)) throw Error("svg_offset");
        props[name] = value;
      } else if (name === "text-anchor" && /^(start|middle|end)$/.test(value))
        props.textAnchor = value;
      else if (name === "dominant-baseline" && /^(central|middle|auto)$/.test(value))
        props.dominantBaseline = value;
      else if (name === "orient" && /^(auto|auto-start-reverse)$/.test(value)) props.orient = value;
      else if (name === "markerUnits" && /^(strokeWidth|userSpaceOnUse)$/.test(value))
        props.markerUnits = value;
      else if (name === "stroke-dasharray" && /^[\d. ,]{1,40}$/.test(value))
        props.strokeDasharray = value;
      else if (
        (name === "stroke-linecap" || name === "stroke-linejoin") &&
        /^(round|butt|square|miter|bevel)$/.test(value)
      )
        props[propName(name)] = value;
      else throw Error("svg_attribute");
    }
    if (tag.name === "svg") {
      if (!props.viewBox) throw Error("svg_size");
      props.role = "img";
      props["aria-label"] = "Mermaid diagram";
      props.className = "mermaid-svg";
    }
    stack.push({ tag: tag.name, props, children: [] });
  });
  parser.on("text", (value) => {
    if (ignoredStyle) return;
    const current = stack.at(-1);
    if (!current) {
      if (value.trim()) throw Error("svg_text");
      return;
    }
    if (value.trim() && !["text", "tspan", "title", "desc"].includes(current.tag))
      throw Error("svg_text");
    if (value.trim()) current.children.push(value);
  });
  parser.on("closetag", (tag) => {
    if (ignoredStyle && tag.name === "style") {
      ignoredStyle = false;
      return;
    }
    const current = stack.pop();
    if (!current || current.tag !== tag.name) throw Error("svg_structure");
    const element = createElement(current.tag, current.props, ...current.children);
    if (stack.length) stack.at(-1)?.children.push(element);
    else root = element;
  });
  parser.write(svg).close();
  if (!root || stack.length || ignoredStyle || references.some((ref) => !ids.has(ref)))
    throw Error("svg_structure");
  return root;
}

export async function renderAdmittedDiagram(source: string, budget: DiagramBudget, prefix: string) {
  if (
    budget.output >= diagramLimits.output ||
    budget.nodes >= diagramLimits.nodes ||
    budget.edges >= diagramLimits.edges
  )
    return;
  // This module is loaded only for admitted fences by the server-only wrapper.
  const { parseMermaid, renderMermaid } = await import("beautiful-mermaid");
  let nodes: number, edges: number;
  if (source.startsWith("sequenceDiagram")) {
    const actors = new Set<string>();
    edges = 0;
    for (const line of source.split("\n").slice(1)) {
      const declared = declaration.exec(line),
        msg = message.exec(line);
      if (declared) actors.add(declared[1]);
      if (msg) {
        actors.add(msg[1]);
        actors.add(msg[2]);
        edges++;
      }
    }
    nodes = actors.size;
    if (nodes > 8 || edges > 24) return;
  } else {
    const expected = flowFacts(source.split("\n"));
    if (!expected) return;
    const graph = parseMermaid(source);
    if (
      graph.nodes.size !== expected.nodes.size ||
      graph.edges.length !== expected.edges.length ||
      [...expected.nodes].some(
        ([id, node]) =>
          graph.nodes.get(id)?.label !== node.label || graph.nodes.get(id)?.shape !== node.shape,
      ) ||
      graph.edges.some(
        (edge, i) =>
          edge.source !== expected.edges[i].source ||
          edge.target !== expected.edges[i].target ||
          edge.label !== expected.edges[i].label,
      )
    )
      return;
    nodes = graph.nodes.size;
    edges = graph.edges.length;
    if (
      nodes > 24 ||
      edges > 36 ||
      graph.subgraphs.length ||
      graph.classDefs.size ||
      graph.nodeStyles.size
    )
      return;
  }
  budget.nodes += nodes;
  budget.edges += edges;
  if (!nodes || budget.nodes > diagramLimits.nodes || budget.edges > diagramLimits.edges) return;
  const svg = await renderMermaid(source, { font: "system-ui", transparent: true });
  const bytes = new TextEncoder().encode(svg).length;
  budget.output += bytes;
  if (bytes > 65536 || budget.output > diagramLimits.output) return;
  // Every admitted flow edge must survive layout as a connector.
  if (!source.startsWith("sequenceDiagram") && (svg.match(/<polyline /g)?.length ?? 0) !== edges)
    return;
  return safeDiagramSvg(svg, prefix);
}
