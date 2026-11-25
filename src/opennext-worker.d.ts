/** Build-generated entrypoint, absent before the first OpenNext build. */
declare module "*.open-next/worker.js" {
  const worker: {
    fetch(request: Request, env: CloudflareEnv, ctx: ExecutionContext): Promise<Response>;
  };
  export default worker;
}
