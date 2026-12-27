import { runWorker } from "../src/server/runtime.ts";

runWorker();
console.log("Worker running. Press Ctrl+C to stop.");
setInterval(() => {}, 60_000);
