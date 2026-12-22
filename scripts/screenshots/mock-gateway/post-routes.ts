// The POST routes outside the research briefs: agent invokes, pairing and clips.
import { GATEWAY_PATHS } from "../../../src/shared/gateway.ts";
import { AGENT_LANES } from "../../../src/shared/types.ts";
import {
  AGENT_INVOKE,
  CLIP_INGEST,
  FETCH_FIXTURE,
  type FedClip,
  PAIR_CONFIRM,
  RELATED,
  type Scenario,
} from "../gateway-fixtures.ts";
import { isObject, jsonResponse, statusResponse } from "./replies.ts";

/**
 * `POST /v1/agents/{agent}` — the invoke route. 404s on any agent this phase
 * does not ship — mirroring the real gateway's "unknown agent" 404 — rather
 * than accepting an arbitrary lane name.
 */
async function invokeAgent(req: Request, agent: string, scenario: Scenario): Promise<Response> {
  if (scenario.onAgentInvoke !== undefined) {
    const text = await req.text();
    scenario.onAgentInvoke(agent, text === "" ? undefined : (JSON.parse(text) as unknown));
  }
  return (AGENT_LANES as readonly string[]).includes(agent)
    ? statusResponse(202, AGENT_INVOKE)
    : new Response(null, { status: 404 });
}

async function ingestClip(req: Request, scenario: Scenario): Promise<Response> {
  if (scenario.onClipIngest !== undefined) {
    const body: unknown = await req.json();
    scenario.onClipIngest((isObject(body) ? body : {}) as FedClip);
  }
  return jsonResponse(scenario.ingest ?? CLIP_INGEST);
}

export async function postResponse(req: Request, url: URL, scenario: Scenario): Promise<Response> {
  // The invoke route carries a path parameter (the agent name), which the
  // exact-match switch below cannot express, so it is checked ahead of it.
  if (url.pathname.startsWith(`${GATEWAY_PATHS.agents}/`)) {
    return invokeAgent(req, url.pathname.slice(GATEWAY_PATHS.agents.length + 1), scenario);
  }
  switch (url.pathname) {
    case GATEWAY_PATHS.pairConfirm:
      return jsonResponse(PAIR_CONFIRM);
    case GATEWAY_PATHS.ingest:
      return ingestClip(req, scenario);
    case GATEWAY_PATHS.related:
      return jsonResponse(scenario.related ?? RELATED);
    case GATEWAY_PATHS.itemsFetch:
      return jsonResponse(scenario.itemsFetch ?? FETCH_FIXTURE);
    // `POST /v1/prereview` (N8.1). Only a scenario that opts in gets an
    // answer: unset, it is a bare 404 — an older gateway without the route,
    // the capability signal the client reads as `unsupported`.
    case GATEWAY_PATHS.prereview:
      return scenario.prereview === undefined
        ? new Response(null, { status: 404 })
        : statusResponse(scenario.prereview.status, scenario.prereview.body);
    default:
      return new Response(null, { status: 404 });
  }
}
