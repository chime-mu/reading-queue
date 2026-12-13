// The capture-only listener: what the internet may reach of the reading app. Runs as its own
// container on the reverse proxy's Docker network (no published port); the proxy serves it over
// HTTPS at READING_PUBLIC_URL. See publicCaptureHandler in capture.ts for what it answers.

import { PUBLIC_HOST, PUBLIC_PORT } from "./config";
import { captureKey, publicCaptureHandler, PUBLIC_BODY_MAX } from "./capture";

const server = Bun.serve({
  hostname: PUBLIC_HOST,
  port: PUBLIC_PORT || 4325,
  maxRequestBodySize: PUBLIC_BODY_MAX,
  fetch: publicCaptureHandler({ key: () => captureKey(), page: `${import.meta.dir}/public/capture.html` }),
});
console.log(`capture-only listener on http://${PUBLIC_HOST}:${server.port}`);
