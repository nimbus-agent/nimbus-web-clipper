/** Guards for the `janitor` lane's answer. */

import type { JanitorFindings } from "../findings.ts";
import { isCount } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isNullableString } from "./values.ts";

// The `janitor` guard rebuilds every object, so a touch's `peerId`, the echoed
// `resourceRef` and `cleanupAction` never reach the projection; idempotent over
// its own output for `sanitiseState`.
type JanitorTouchView = JanitorFindings["peersTouched"][number];

function janitorTouchFrom(v: unknown): JanitorTouchView | undefined {
  if (!isObject(v) || !isNullableString(v["who"])) {
    return undefined;
  }
  const days = v["lastSeenDaysAgo"];
  if (days !== null && !isCount(days)) {
    return undefined;
  }
  return { who: v["who"], lastSeenDaysAgo: days };
}

export function janitorFindingsFrom(raw: Record<string, unknown>): JanitorFindings | undefined {
  const query = raw["query"];
  if (!isObject(query)) {
    return undefined;
  }
  const idleDays = query["idleDays"];
  if (!isCount(idleDays) || idleDays < 1) {
    return undefined;
  }
  const { idle, proposalSuppressed, peersClear } = raw;
  if (
    typeof idle !== "boolean" ||
    typeof proposalSuppressed !== "boolean" ||
    !isCount(peersClear) ||
    !Array.isArray(raw["peersTouched"])
  ) {
    return undefined;
  }
  const peersTouched: JanitorTouchView[] = [];
  for (const el of raw["peersTouched"]) {
    const touch = janitorTouchFrom(el);
    if (touch === undefined) {
      return undefined;
    }
    peersTouched.push(touch);
  }
  return {
    kind: "janitor",
    query: { idleDays },
    idle,
    proposalSuppressed,
    peersClear,
    peersTouched,
  };
}
