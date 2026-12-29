/** Starts the worker with the server, so one process runs everything. Set WORKER=off to run it on its own with bun run worker. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.WORKER === "off") return;
  const { runWorker } = await import("./server/runtime.ts");
  runWorker();
}
