// The five research-brief routes and the run state behind them.
import { GATEWAY_PATHS } from "../../../src/shared/gateway.ts";
import {
  BRIEF_REPORT,
  type FedBriefCreate,
  type FedBriefSource,
  INDEX_BRIEF_REPORT,
  type Scenario,
} from "../gateway-fixtures.ts";
import { isObject, jsonResponse, statusResponse } from "./replies.ts";

/**
 * One mock server's live brief runs, keyed by the id it issued. Created per
 * `startMockGateway` call and closed over by that server alone — NOT module
 * scope, so two harnesses (or two suites' servers) alive in one process
 * cannot see each other's counts, the same isolation every other per-test
 * fixture in this file gets from being constructed fresh.
 *
 * `nextId` is a monotonic counter held alongside the map, not `byId.size` —
 * this file never deletes a run, so today the two agree, but sizing off the
 * map would silently start reissuing ids the moment something did.
 */
export interface BriefRuns {
  readonly byId: Map<
    string,
    { expected: number; received: number; useIndex: boolean; polls: number }
  >;
  nextId(): string;
}

export function newBriefRuns(): BriefRuns {
  const byId = new Map<
    string,
    { expected: number; received: number; useIndex: boolean; polls: number }
  >();
  let counter = 0;
  return {
    byId,
    nextId: () => {
      counter += 1;
      return `brief-${counter}`;
    },
  };
}

/** `expected` is echoed from what create declared, so the page's
 *  received/expected counter is real rather than fixed. */
async function createRun(req: Request, scenario: Scenario, runs: BriefRuns): Promise<Response> {
  const body: unknown = await req.json();
  const sources = isObject(body) && Array.isArray(body["sources"]) ? body["sources"] : [];
  const useIndex = isObject(body) && body["useIndex"] === true;
  scenario.onBriefCreate?.((isObject(body) ? body : {}) as FedBriefCreate);
  const id = runs.nextId();
  runs.byId.set(id, { expected: sources.length, received: 0, useIndex, polls: 0 });
  return jsonResponse({ id, status: "collecting", expected: sources.length });
}

type Run = BriefRuns["byId"] extends Map<string, infer R> ? R : never;

/** `briefRunningPolls` answers that many polls of each run with `running`
 *  first, so a client's own poll loop is exercised rather than skipped. */
function pollRun(run: Run, scenario: Scenario): Response {
  run.polls += 1;
  if (run.polls <= (scenario.briefRunningPolls ?? 0)) {
    return jsonResponse({ status: "running" });
  }
  // Only a run that asked to search the index ever gets clip citations back
  // — a run that did not must see none at all, the same as the real gateway.
  return jsonResponse({
    status: "done",
    report: run.useIndex ? INDEX_BRIEF_REPORT : BRIEF_REPORT,
  });
}

async function actOnRun(
  req: Request,
  action: string | undefined,
  run: Run,
  scenario: Scenario,
): Promise<Response> {
  // Every action below is method-checked, not just `sources`: a GET to
  // `.../sources`, or a GET/PUT to `.../run` or `.../save`, is a client bug
  // exactly as an unknown run id is — the cheerful 200 default exists for the
  // base poll route (`GET`, no action), not for these.
  const expectedMethod = action === undefined ? "GET" : "POST";
  if (req.method !== expectedMethod) {
    return new Response(null, { status: 405 });
  }
  if (action === "sources") {
    scenario.onBriefSource?.((await req.json()) as FedBriefSource);
    run.received += 1;
    return jsonResponse({ accepted: true, received: run.received, expected: run.expected });
  }
  if (action === "run") {
    return jsonResponse({ status: "running" });
  }
  if (action === "save") {
    return jsonResponse({ itemId: "item-1" });
  }
  return pollRun(run, scenario);
}

/**
 * The reply for a research-brief request; `null` when it is not one. The poll
 * route (`GET /v1/briefs/{id}`) is not POST — create is the bare base, the
 * other four append `/{id}` and an action — so this runs ahead of the POST-only
 * gate.
 */
export async function briefResponse(
  req: Request,
  url: URL,
  scenario: Scenario,
  runs: BriefRuns,
): Promise<Response | null> {
  if (url.pathname === GATEWAY_PATHS.briefs && req.method === "POST") {
    return createRun(req, scenario, runs);
  }
  const brief = /^\/v1\/briefs\/([^/]+)(?:\/(sources|run|save))?$/.exec(url.pathname);
  if (brief === null) {
    return null;
  }
  const run = runs.byId.get(brief[1] ?? "");
  if (run === undefined) {
    // An id this server never issued. 404 rather than a cheerful default: a
    // fixture that answers for a run it does not have hides a client bug.
    return statusResponse(404, { error: "not_found" });
  }
  return actOnRun(req, brief[2], run, scenario);
}
