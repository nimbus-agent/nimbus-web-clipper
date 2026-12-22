// Loopback mock of the Nimbus gateway's locked endpoints, plus a sample
// article page to inject the related panel into. Dev/CI fixture only — never
// bundled into dist/. Run directly: `bun run mock-gateway`.
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { fileURLToPath } from "node:url";
import type { Scenario } from "./gateway-fixtures.ts";
import { type BriefRuns, briefResponse, newBriefRuns } from "./mock-gateway/brief-routes.ts";
import { pageResponse } from "./mock-gateway/pages.ts";
import { postResponse } from "./mock-gateway/post-routes.ts";
import { readResponse } from "./mock-gateway/read-routes.ts";

export { type BriefRuns, newBriefRuns } from "./mock-gateway/brief-routes.ts";
export { HARD_PAGE_PARTS, HARD_PAGES } from "./mock-gateway/pages.ts";

export const DEFAULT_PORT = 8765;

/** Resolves after `ms` — the one legitimate use of a timer in this file: a
 *  scenario-requested, deliberate delay, never an arbitrary wait a caller
 *  didn't ask for. */
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Pure request→response routing, over the Fetch API's `Request`/`Response`
 * so it is unit-testable without a real socket. `startMockGateway` is the
 * only caller that adapts this to a Node `http.Server`.
 */
export async function handleRequest(
  req: Request,
  scenario: Scenario = {},
  runs: BriefRuns = newBriefRuns(),
): Promise<Response> {
  const url = new URL(req.url);
  scenario.onRequest?.(url.pathname, url.search);
  const delayMs = scenario.delayMs?.[url.pathname];
  if (delayMs !== undefined && delayMs > 0) {
    await wait(delayMs);
  }
  const override = scenario.status?.[url.pathname];
  if (override !== undefined && override !== 200) {
    return new Response(null, { status: override });
  }
  const page = req.method === "GET" ? await pageResponse(url.pathname) : null;
  const answered =
    page ?? readResponse(req, url, scenario) ?? (await briefResponse(req, url, scenario, runs));
  if (answered !== null) {
    return answered;
  }
  return req.method === "POST"
    ? postResponse(req, url, scenario)
    : new Response(null, { status: 405 });
}

function toFetchHeaders(incoming: IncomingMessage["headers"]): Headers {
  const headers = new Headers();
  for (const [key, value] of Object.entries(incoming)) {
    if (typeof value === "string") {
      headers.set(key, value);
    } else if (Array.isArray(value)) {
      headers.set(key, value.join(", "));
    }
  }
  return headers;
}

/** Buffer the whole request body. Node's `IncomingMessage` is a readable
 *  stream, and the brief routes are the first ones in this file that need the
 *  POST body at all (every earlier route ignores it) — so buffering it here,
 *  once, is simpler than teaching `Request` to stream a Node stream, and a
 *  loopback dev fixture has no reason to handle a body large enough for that
 *  to matter. */
async function readBody(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks);
}

async function serve(
  req: IncomingMessage,
  res: ServerResponse,
  port: number,
  scenario: Scenario,
  runs: BriefRuns,
): Promise<void> {
  const method = req.method ?? "GET";
  // Fetch's `Request` refuses a body on GET/HEAD, so only buffer — and only
  // attach — one for a method that can carry one.
  const bodyBuf = method === "GET" || method === "HEAD" ? null : await readBody(req);
  const request = new Request(`http://127.0.0.1:${port}${req.url ?? "/"}`, {
    method,
    headers: toFetchHeaders(req.headers),
    ...(bodyBuf !== null && bodyBuf.length > 0 ? { body: new Uint8Array(bodyBuf) } : {}),
  });
  const response = await handleRequest(request, scenario, runs);
  res.writeHead(response.status, Object.fromEntries(response.headers));
  res.end(response.body === null ? undefined : await response.text());
}

export function startMockGateway(scenario: Scenario = {}, port: number = DEFAULT_PORT): Server {
  // One run map per server, closed over here — see `newBriefRuns`'s own
  // comment for why this must not live at module scope.
  const runs = newBriefRuns();
  const server = createServer((req, res) => {
    serve(req, res, port, scenario, runs).catch(() => {
      res.writeHead(500).end();
    });
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`mock gateway listening on http://127.0.0.1:${port}`);
  });
  return server;
}

// Start only when run directly (not when imported by the capture driver).
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startMockGateway();
}
