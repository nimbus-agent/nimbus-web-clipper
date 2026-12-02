// src/brief/brief-failure.ts
// A brief's failure reasons in the user's words — shared by the brief page and
// the in-page panel's ask section (Phase 1.1), so the two never drift apart.
//
// Every unknown reason is shown as text rather than dropped: the gateway's
// vocabulary grows on its own schedule, and a blank error is worse than a
// raw code the user can search for.

/** Where the failure is shown — the only reason that differs is `no_sources`. */
export type BriefFailureSurface = "panel" | "page";

// A Map, not an object literal: a reason such as `constructor` must read as
// unknown, never as something inherited from Object.prototype.
const FAILURE_TEXT: ReadonlyMap<string, string> = new Map(
  Object.entries({
    not_paired: "This browser isn't paired with a gateway — pair this browser in Options.",
    unauthorized: "Your gateway no longer accepts this browser — re-pair it in Options.",
    insufficient_scope:
      "This browser's pairing can't run briefs — run `nimbus clip scopes` on the gateway and add briefs.",
    busy: "Your gateway is already writing three briefs — try again shortly.",
    rate_limited: "Your gateway is rate-limiting requests — try again in a minute.",
    disabled: "Briefs are turned off on your gateway.",
    unreachable: "Couldn't reach your gateway — is Nimbus running?",
    "url-changed": "This tab has moved on — re-read the page first.",
    no_sources_captured: "The page couldn't be read, so there was nothing to answer from.",
    expired: "This answer is no longer available — your gateway only keeps a brief for a while.",
    server_error: "Nimbus hit an error answering this — try again.",
  }),
);

const NO_SOURCES: Readonly<Record<BriefFailureSurface, string>> = {
  panel:
    "Nimbus can't read this tab — grant access in Options, or open the panel from the toolbar.",
  page: "None of the picked pages can be read any more — pick them again.",
};

export function briefFailureText(reason: string, where: BriefFailureSurface): string {
  if (reason === "no_sources") {
    return NO_SOURCES[where];
  }
  return FAILURE_TEXT.get(reason) ?? `Couldn't finish this brief: ${reason}.`;
}

const SOURCE_REASON_TEXT: ReadonlyMap<string, string> = new Map(
  Object.entries({
    empty: "no readable text on the page",
    "url-changed": "the tab moved on before it was read",
    "injection-failed": "Nimbus couldn't run on the page",
    restricted: "the browser doesn't allow reading this page",
    refused: "your gateway refused it",
    rate_limited: "your gateway was busy",
    unreachable: "couldn't reach your gateway",
    run_capacity: "too much text for one brief",
  }),
);

/** Why ONE source was not read — a capture error or a feed refusal. */
export function sourceReasonText(reason: string): string {
  return SOURCE_REASON_TEXT.get(reason) ?? reason;
}
