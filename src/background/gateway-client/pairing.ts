/** Pairing, the health probe and connector health. */

import { type ConnectorHealth, parseConnectorHealth } from "../../shared/connector-health.ts";
import { endpointUrl, isLoopbackOrigin } from "../../shared/gateway.ts";
import { isObject } from "../../shared/is-object.ts";
import type { PairError } from "../../shared/types.ts";
import { readJson } from "../http-json.ts";
import { type FetchLike, getJson, getJsonAt, postJson } from "./transport.ts";

const PAIR_TIMEOUT_MS = 5_000;
const HEALTH_TIMEOUT_MS = 800;
const CONNECTORS_TIMEOUT_MS = 2_000;

export async function confirmPair(
  origin: string,
  code: string,
  doFetch: FetchLike = fetch,
): Promise<{ ok: true; token: string; label: string } | { ok: false; reason: PairError }> {
  let res: Response;
  try {
    res = await postJson(doFetch, origin, "pairConfirm", { code }, {}, PAIR_TIMEOUT_MS);
  } catch {
    return { ok: false, reason: "unreachable" };
  }
  if (res.status === 200) {
    const data = await readJson(res);
    if (isObject(data) && typeof data["token"] === "string" && typeof data["label"] === "string") {
      return { ok: true, token: data["token"], label: data["label"] };
    }
    return { ok: false, reason: "server_error" };
  }
  if (res.status === 403) {
    return { ok: false, reason: "pairing_failed" };
  }
  return { ok: false, reason: "server_error" };
}

/**
 * Is a Nimbus gateway answering on this origin?
 *
 * Discovery's probe, sent before any connection exists, to candidate origins
 * nothing else has checked. That is exactly why the loopback check is repeated
 * here rather than assumed: every other route goes to an origin that already
 * passed it — the pairing request to one `handlePair` has just checked, and
 * everything after pairing to the stored connection's, bearer or not — so this
 * must not become the one place I6 is enforced more loosely. Today
 * `DISCOVERY_CANDIDATES` is a frozen constant and the check cannot fail — it is
 * asserted anyway, for whoever makes that list configurable.
 *
 * Returns a plain boolean: a probe has exactly two outcomes the caller can act
 * on, and any richer result would tempt a caller into treating "the gateway said
 * something odd" as "the gateway is up".
 */
export async function probeHealth(origin: string, doFetch: FetchLike = fetch): Promise<boolean> {
  if (!isLoopbackOrigin(origin)) {
    return false;
  }
  let res: Response;
  try {
    res = await getJsonAt(doFetch, endpointUrl(origin, "health"), {}, HEALTH_TIMEOUT_MS);
  } catch {
    // Connection refused, DNS failure, or the 800ms abort. All mean "not here".
    return false;
  }
  if (!res.ok) {
    return false;
  }
  // Shape-check the body: something else listening on 7474 can return 200.
  //
  // `readJson` is deliberately OUTSIDE the try above, and that is safe: it is
  // total — it catches its own `res.json()` rejection and returns null (see
  // http-json.ts), so a non-JSON body from whatever else is on this port yields
  // `null` here, not a throw. Do not widen the try to cover it; a catch that can
  // never fire reads as a real failure mode to the next person.
  const data = await readJson(res);
  return isObject(data) && data["status"] === "ok";
}

/**
 * `GET /v1/connectors` — the gateway's per-connector health, used to decide whether a
 * dashboard's service lanes can answer at all.
 *
 * Two things differ from every other call here. It takes **no bearer**: upstream
 * classifies this route `{ kind: "public" }` (`ipc/http-route-auth.ts`), so there is no
 * token to send and no 401/403 to map. And **every failure is the same failure** — a 404
 * from a gateway too old to serve it, an unreachable gateway, a timeout, or a body that
 * fails the guard all return `null`, which the caller renders as today's ungated
 * behaviour. The gate is an improvement on a working panel, never a new way for one to
 * break.
 *
 * The caller still checks that a pairing exists before calling: pairing is the consent
 * moment, and an unpaired extension makes no gateway reads.
 */
export async function getConnectors(
  origin: string,
  doFetch: FetchLike = fetch,
): Promise<ReadonlyMap<string, ConnectorHealth> | null> {
  let res: Response;
  try {
    res = await getJson(doFetch, origin, "connectors", {}, {}, CONNECTORS_TIMEOUT_MS);
  } catch {
    return null;
  }
  if (res.status !== 200) {
    return null;
  }
  return parseConnectorHealth(await readJson(res));
}
