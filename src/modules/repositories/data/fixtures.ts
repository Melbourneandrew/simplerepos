import type { Repo } from "../domain/repository";
export const samples: Repo[] = [
  {
    owner: "andrew",
    name: "simplerepos",
    description: "A small home for your repositories. Just Git, code, and a README.",
    visibility: "public",
    language: "TypeScript",
    updated: "2 hours ago",
  },
  {
    owner: "andrew",
    name: "dotfiles",
    description: "A few things that make a new machine feel like home.",
    visibility: "public",
    language: "Shell",
    updated: "yesterday",
  },
  {
    owner: "andrew",
    name: "field-notes",
    description: "Notes, experiments, and things worth coming back to.",
    visibility: "private",
    language: "Markdown",
    updated: "3 days ago",
  },
];
export const branches = ["main", "dev", "feat/access-login"];
export const commits = [
  { hash: "a41e8d2", message: "Keep things simple", date: "2 hours ago", author: "andrew" },
  {
    hash: "e93c7b1",
    message: "Add repository file browser",
    date: "5 hours ago",
    author: "andrew",
  },
  {
    hash: "7b2f9c4",
    message: "Wire up the Artifacts adapter",
    date: "yesterday",
    author: "andrew",
  },
  {
    hash: "2f81d06",
    message: "Add D1 schema for accounts and repositories",
    date: "yesterday",
    author: "andrew",
  },
  { hash: "a069c3e", message: "Initial commit", date: "2 days ago", author: "andrew" },
];
export type FileEntry = { name: string; kind: "file" | "directory"; message: string; date: string };
export const files: Record<string, FileEntry[]> = {
  "": [
    { name: "src", kind: "directory", message: "Add repository file browser", date: "5 hours ago" },
    {
      name: "migrations",
      kind: "directory",
      message: "Add D1 schema for accounts and repositories",
      date: "yesterday",
    },
    { name: ".gitignore", kind: "file", message: "Initial commit", date: "2 days ago" },
    { name: "README.md", kind: "file", message: "Keep things simple", date: "2 hours ago" },
    {
      name: "package.json",
      kind: "file",
      message: "Wire up the Artifacts adapter",
      date: "yesterday",
    },
    {
      name: "wrangler.jsonc",
      kind: "file",
      message: "Wire up the Artifacts adapter",
      date: "yesterday",
    },
  ],
  src: [
    { name: "app", kind: "directory", message: "Add repository file browser", date: "5 hours ago" },
    { name: "lib", kind: "directory", message: "Wire up the Artifacts adapter", date: "yesterday" },
  ],
  "src/app": [
    { name: "page.tsx", kind: "file", message: "Add repository file browser", date: "5 hours ago" },
    { name: "layout.tsx", kind: "file", message: "Initial commit", date: "2 days ago" },
  ],
  "src/lib": [
    {
      name: "artifacts.ts",
      kind: "file",
      message: "Wire up the Artifacts adapter",
      date: "yesterday",
    },
  ],
  migrations: [
    {
      name: "0001_initial.sql",
      kind: "file",
      message: "Add D1 schema for accounts and repositories",
      date: "yesterday",
    },
  ],
};
export function content(path: string, name: string): string | undefined {
  const contents: Record<string, string> = {
    "README.md": `# ${name}\n\nA small home for your repositories.\n\nJust Git, code, and a README. No pipelines, project boards, or notifications to catch up on.\n\n## Getting started\n\nClone the repository and make yourself at home.\n\n\`\`\`sh\ngit clone https://git.example.com/andrew/${name}.git\ncd ${name}\n\`\`\`\n\n## Built with\n\n- Next.js and OpenNext\n- Cloudflare Workers\n- Cloudflare Artifacts for Git storage\n- D1 for accounts and repository metadata\n- Cloudflare Access for sign-in\n\n## License\n\nMIT\n`,
    "package.json":
      '{\n  "name": "simplerepos",\n  "private": true,\n  "scripts": {\n    "dev": "next dev",\n    "build": "opennextjs-cloudflare build",\n    "deploy": "opennextjs-cloudflare deploy"\n  }\n}\n',
    "wrangler.jsonc":
      '{\n  "name": "simplerepos",\n  "main": ".open-next/worker.js",\n  "compatibility_flags": ["nodejs_compat"],\n  "artifacts": [{\n    "binding": "ARTIFACTS",\n    "namespace": "simplerepos"\n  }]\n}\n',
    ".gitignore": "node_modules/\n.next/\n.open-next/\n.wrangler/\n.dev.vars\n.env\n",
    "src/app/page.tsx":
      "export default async function Page() {\n  const repositories = await listRepositories();\n\n  return (\n    <main>\n      <h1>Your repositories</h1>\n      <RepositoryList repositories={repositories} />\n    </main>\n  );\n}\n",
    "src/app/layout.tsx":
      'import "./globals.css";\n\nexport default function Layout({ children }) {\n  return (\n    <html lang="en" className="dark">\n      <body>{children}</body>\n    </html>\n  );\n}\n',
    "src/lib/artifacts.ts":
      "// Planned server-side adapter interface.\n// UI preview uses sample data until storage is connected.\nexport interface RepositoryStore {\n  listFiles(ref: string, path: string): Promise<FileEntry[]>;\n  readFile(ref: string, path: string): Promise<string>;\n  log(ref: string): Promise<Commit[]>;\n}\n",
    "migrations/0001_initial.sql":
      "CREATE TABLE users (\n  id TEXT PRIMARY KEY,\n  username TEXT NOT NULL UNIQUE,\n  access_sub TEXT NOT NULL UNIQUE\n);\n\nCREATE TABLE repos (\n  id TEXT PRIMARY KEY,\n  owner_id TEXT NOT NULL REFERENCES users(id),\n  name TEXT NOT NULL,\n  visibility TEXT NOT NULL DEFAULT 'private',\n  UNIQUE(owner_id, name)\n);\n",
  };
  return contents[path];
}
