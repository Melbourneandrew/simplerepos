export {};

declare global {
  // Bridge Wrangler bindings to OpenNext without redeclaring its optional assets.
  interface CloudflareEnv extends Omit<Cloudflare.Env, "ASSETS"> {}
}
