import { readFileSync, writeFileSync } from "node:fs";

// Build preparation only. Never import this Node filesystem adapter in a route.
const source = new URL("./simplerepos/SKILL.md", import.meta.url);
const output = new URL("./document.generated.ts", import.meta.url);
const bytes = readFileSync(source);
const markdown = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
if (!Buffer.from(markdown, "utf8").equals(bytes)) {
  throw new Error("Guidance must be lossless UTF-8 without a BOM");
}
const generated = [
  "// Generated from simplerepos/SKILL.md; do not edit. Run: npx tsx src/modules/guidance/generate.ts",
  "// biome-ignore format: Generated string preserves the canonical Markdown bytes.",
  `export const guidanceMarkdown = ${JSON.stringify(markdown)};`,
  "",
].join("\n");
if (process.argv.includes("--check")) {
  if (readFileSync(output, "utf8") !== generated) {
    throw new Error("Guidance drift: run npx tsx src/modules/guidance/generate.ts before building");
  }
} else {
  writeFileSync(output, generated, "utf8");
}
