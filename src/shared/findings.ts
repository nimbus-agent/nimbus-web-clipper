// src/shared/findings.ts
// The typed half of an agent answer.
//
// The gateway sends `findings` — the full typed brief — alongside the flattened
// `brief` markdown on every agent run, and has since the route shipped. This
// module is where those shapes are named. See `docs/architecture/lane-answers.md`, "The
// typed lane answer: projection, guard, renderer" — the phase's design spec
// was pruned once C8 shipped and lives on in git history.
//
// Types come from @nimbus-dev/sdk. Every import from the SDK is `import type`,
// and the re-export below is `export type … from`: a value import or re-export
// would put SDK code into the shipped bundle, which the "bundled, no runtime
// deps" rule forbids — see `docs/architecture/lane-answers.md` for how
// `scripts/check-build.mjs` enforces that at build time. The one
// hand-declared type below, `DecisionsEntry`, is not a mirror standing in for
// something the SDK does not publish (it publishes a wider `DecisionsEntry`
// of its own) — it is a deliberate narrowing of that wider shape; see its own
// comment for why.

import type {
  CatchupSection,
  DecisionEvidence,
  ExpertFinding,
  ExtractionSource,
  FederatedItemLite,
  GlossaryEntry,
  GlossaryMatchedVia,
  HuddleContribution,
  ImpactFinding,
  JanitorBrief,
  JanitorPeerTouch,
  OwnershipCoverage,
  OwnershipTargetView,
  WhyChangeSubject,
  WhyFinding,
  WhyItemSubject,
  WhySubject,
} from "@nimbus-dev/sdk";
import type { ExcellenceFindings } from "./excellence.ts";

// The SDK vocabulary the rest of `src/` reads through this module. Re-exported
// straight from the SDK rather than through the import above, which names only
// what this file uses itself.
export type {
  CatchupItem,
  CatchupSection,
  DecisionEvidence,
  Evidence,
  EvidenceKind,
  ExpertFinding,
  ExtractionSource,
  GapNote,
  GlossaryDefinitionSource,
  GlossaryEntry,
  GlossaryMatchedVia,
  GlossarySourceRef,
  ImpactFinding,
  OwnershipCoverage,
  OwnershipOwner,
  OwnershipTargetView,
  SynthesisDiscardReason,
  SynthesisProvenance,
  WhyChangeSubject,
  WhyFinding,
  WhyItemSubject,
  WhyLane,
  WhySubject,
} from "@nimbus-dev/sdk";

/**
 * The `why` lane's payload, as a CLIENT PROJECTION of `WhyBrief`.
 *
 * Not the SDK type verbatim, deliberately (§4.1): the base fields
 * (`gaps`, `agentVersion`, `generatedAt`, `latencyMs`) are NOT duplicated here.
 * `gaps` is stored once as a sibling of `findings` on `LaneState`, so it survives
 * a findings drop and is available on lanes whose arm does not exist yet. What
 * this type holds is what this client renders, which is also what the byte bound
 * in agent-run-store.ts is protecting.
 *
 * The three subjects are alternatives, never a union — the gateway upholds that
 * and the type cannot. A renderer reads whichever is non-null and must not
 * assume the other two are absent keys rather than nulls.
 */
export type WhyFindings = {
  readonly kind: "why";
  readonly findings: readonly WhyFinding[];
  readonly subject: WhySubject | null;
  readonly changeSubject: WhyChangeSubject | null;
  readonly itemSubject: WhyItemSubject | null;
};

/**
 * The `glossary` lane's payload, as a client projection (§4.1).
 *
 * `stats` is deliberately not projected: every field on it is a corpus-level
 * diagnostic the panel does not render. `gaps` is the honesty channel and lives
 * as a sibling on `LaneState`.
 */
export type GlossaryFindings = {
  readonly kind: "glossary";
  readonly entries: readonly GlossaryEntry[];
  /**
   * How the resolved term was matched. Rendered as a badge on the term
   * heading when `"synonym"` — a fact worth surfacing, since it tells the
   * reader the word they selected is not the canonical one. `"exact"` and
   * `null` render nothing extra.
   *
   * `mode` (list/term/miss) is deliberately NOT projected here, unlike
   * `matchedVia`: the renderer branches only on `entries.length`, never on
   * `mode`, so gating on it would reject briefs this client could render —
   * exactly the rule this module's header states.
   */
  readonly matchedVia: GlossaryMatchedVia;
  readonly suggestions: readonly string[];
};

/**
 * The gateway's own `DecisionsEntry` (`@nimbus-dev/sdk`) also carries `explain`
 * and `matchedVia`. This client type is a DELIBERATE NARROWING of that shape,
 * not a stand-in mirror awaiting SDK publication — see `DecisionsFindings`'s
 * comment below for why those two fields are dropped. Keep it hand-declared
 * (rather than importing the SDK's wider type) so this stays true: nothing here
 * claims a field `isDecisionsEntry` does not validate.
 */
export type DecisionsEntry = {
  readonly id: string;
  readonly statement: string;
  readonly rationale: string | null;
  readonly alternatives: readonly string[];
  readonly confidence: number;
  readonly decidedAt: number;
  readonly hasAdr: boolean;
  readonly extractionSource: ExtractionSource | null;
  readonly evidence: readonly DecisionEvidence[];
};

/**
 * The `decisions` lane's payload, as a client projection (§4.1).
 *
 * `explain` is not projected: it is populated only when the caller asks for it
 * and this client never does, so it is always empty. `matchedVia` is a routing
 * detail of the service filter, not something a reader can act on. From `stats`
 * only `truncatedSources` survives — it is the honesty signal, and the rest are
 * corpus diagnostics.
 */
export type DecisionsFindings = {
  readonly kind: "decisions";
  readonly entries: readonly DecisionsEntry[];
  /**
   * How many source items in this window were indexed with a truncated body.
   * Rendered as a caveat: a decision extracted from a cut body may be partial.
   */
  readonly truncatedSources: number;
};

/**
 * The `expert` lane's payload, as a client projection of `ExpertBrief` (§4.1).
 *
 * `query` is not projected: the panel already knows what was asked (it asked
 * it), so echoing the topic back adds nothing the renderer needs. `Evidence.itemId`
 * is a genuine item id — one of two link-less C8.3 lanes (alongside `catchup`)
 * this phase (2026-09-08-a-title-you-can-follow) gave a resolver: task 3
 * resolves it against `/v1/items/resolve-ids` into an `ItemUrlMap`, and task 4's
 * `renderExpertFindings` renders evidence titles through `findingLink` with it.
 */
export type ExpertFindings = {
  readonly kind: "expert";
  readonly ranked: readonly ExpertFinding[];
};

/**
 * The `impact` lane's payload, as a client projection of `ImpactBrief` (§4.1).
 *
 * `query` is not projected, same reasoning as `ExpertFindings`: the panel
 * already knows what was asked.
 *
 * **`ImpactFinding.affectedItemId` is not an item id.** It is a
 * `graph_entity.id` — every one of the gateway's five impact sub-lanes selects
 * `e.id FROM graph_entity` (`agents/impact.ts:218,264,308,343,378`). So is
 * `startEntityId`, or the synthetic `` `item:${id}` `` string on the topic arm.
 * Spec §4.6 records this. Neither field is rendered as an item reference, given
 * a resolver, or shown to the reader at all — `affectedTitle` is what a reader
 * can use, and this projection keeps `affectedItemId` only because the guard
 * validates the field the wire sends, not because anything downstream reads it.
 *
 * `startEntityId` stays `string | null` rather than being dropped: `null` means
 * the change's own start point did not resolve in the graph, which is a
 * reportable fact distinct from "nothing downstream is indexed" — collapsing
 * the two would make a real gap look like a clean, empty result.
 */
export type ImpactFindings = {
  readonly kind: "impact";
  readonly startEntityId: string | null;
  readonly affected: readonly ImpactFinding[];
};

/**
 * The `catchup` lane's payload, as a client projection of `CatchupBrief`
 * (§4.1). `query` is not projected, same reasoning as `ExpertFindings`: the
 * panel already knows what was asked (it asked for everything `sinceMs`).
 *
 * `selfPersonId` and `involvement` ARE kept, unlike `query` — they are not an
 * echo of the request, they are the whole basis on which the window was
 * filtered down to *this reader*, and the flattened markdown never prints
 * `involvement` at all. `involvement` is kept as the wire's own nested object,
 * verbatim, rather than flattened into sibling fields on this type: flattening
 * is exactly what made `decisionsFindingsFrom` fail its own idempotence check
 * (see that guard's comment), so every nested object in this projection is
 * copied through unchanged instead.
 *
 * `sections` keeps `CatchupSection`/`CatchupItem` as the SDK types them,
 * including `totalItemsInWindow` alongside `items` — the truncation fact a
 * reader needs to tell a quiet window from a truncated one, which the prose
 * also never prints.
 */
export type CatchupFindings = {
  readonly kind: "catchup";
  readonly selfPersonId: string | null;
  readonly involvement: {
    readonly ownedServices: readonly string[];
    readonly activeRepos: readonly string[];
    readonly incidentServices: readonly string[];
    readonly collaboratorPersonIds: readonly string[];
  };
  readonly sections: readonly CatchupSection[];
};

/**
 * The `ownership` lane's payload, as a client projection of `OwnershipBrief`
 * (§4.1). This lane carries no item id at all: `OwnershipOwner.externalId` is
 * a PERSON id and `OwnershipTargetView.displayPath` is a PATH, so there is no
 * URL anywhere on this brief to begin with — unlike `expert`/`catchup`, which
 * DO have a resolver (2026-09-08-a-title-you-can-follow, task 3), or `impact`,
 * whose `affectedItemId` merely looks like an item id and is not one (see
 * `ImpactFindings`'s own comment).
 *
 * `query` is not projected, same reasoning as `ExpertFindings`: the panel
 * already knows what was asked. The top-level `service: { id } | null` is
 * also dropped — it is redundant with `target`/`parentDirectory`'s own `kind`
 * (a `"service"` target already IS the service ownership answer), and no
 * render spec calls for a bare id line the reader cannot act on.
 *
 * `target` and `parentDirectory` are kept as `OwnershipTargetView | null`
 * VERBATIM, not flattened — see `CatchupFindings`'s comment for why every
 * nested object in these projections is copied through unchanged rather than
 * rebuilt field-by-field; that is exactly the flattening that broke
 * `decisionsFindingsFrom`'s idempotence.
 *
 * `coverage` is kept whole too, even though the renderer reads only
 * `lastPassAt` from it. Unlike `DecisionsFindings.truncatedSources` — where
 * the guard pulls one field out of `stats` and leaves the rest unchecked —
 * `isOwnershipCoverage` (findings-guards.ts) validates every one of
 * `OwnershipCoverage`'s ten counters, because a `coverage` object missing one
 * is a malformed brief, not a brief this client renders less of. Since the
 * guard validates the whole shape, keeping the whole shape here does not
 * claim a guarantee nothing checks — the same test `ImpactFindings.affected`
 * `.affectedItemId` passes despite not being rendered either.
 */
export type OwnershipFindings = {
  readonly kind: "ownership";
  readonly target: OwnershipTargetView | null;
  readonly parentDirectory: OwnershipTargetView | null;
  readonly coverage: OwnershipCoverage;
};

/** One on-call shift as the `oncall` lane renders it (a projection of the gateway's `OncallNowShift`). */
export type OncallShiftView = {
  readonly userName: string;
  readonly scheduleName: string | null;
  readonly policyName: string | null;
  readonly level: number | null;
  readonly endMs: number | null;
  readonly isMe: boolean;
  readonly source: "pagerduty" | "jsm";
};

/** Who is on call, as the `oncall` lane renders it. */
export type OncallNow = {
  readonly status: "ok" | "none_on_call" | "no_match" | "no_data";
  readonly shifts: readonly OncallShiftView[];
  readonly next: readonly OncallShiftView[];
  readonly sources: readonly {
    readonly source: "pagerduty" | "jsm";
    readonly stale: boolean;
  }[];
  readonly gaps: readonly string[];
};

/** A titled, possibly link-less row of the `oncall` brief. */
export type OncallLink = { readonly title: string; readonly url: string | null };

/**
 * The `oncall` lane's payload: a PROJECTION of the gateway's `OncallBrief`
 * (Nimbus `packages/gateway/src/agents/_lib/oncall-types.ts`), holding only what
 * the renderer reads. Wire nesting is kept (`incident`, `binding`) so the guard
 * is idempotent over its own output - `sanitiseState` re-runs it on every read.
 */
export type OncallFindings = {
  readonly kind: "oncall";
  readonly incident: { readonly openedAtMs: number | null };
  /** `lastSyncMs`, not the wire's `ageMs`: an age frozen at generation time goes stale under cache replay. */
  readonly syncFreshness: {
    readonly lastSyncMs: number | null;
    readonly reason: "no_sync_record" | "never_synced" | null;
  };
  readonly onCallNow: OncallNow | null;
  /** Both ids: each `null` means a different section was never looked up (see oncall-view.ts). */
  readonly binding: {
    readonly nimbusServiceId: string | null;
    readonly pagerdutyServiceId: string | null;
  };
  readonly deployment:
    | (OncallLink & {
        readonly environment: string;
        readonly startedAtMs: number;
        readonly conclusion: string;
      })
    | null;
  readonly change:
    | (OncallLink & {
        readonly additions: number | null;
        readonly deletions: number | null;
        readonly changedFiles: number | null;
      })
    | null;
  readonly ciRun: (OncallLink & { readonly conclusion: string | null }) | null;
  readonly messages: readonly OncallLink[];
  readonly priorIncidents: readonly (OncallLink & {
    readonly closed: boolean;
    readonly resolvedAtMs: number | null;
    readonly resolvedByEmail: string | null;
  })[];
  readonly counts: { readonly messages: number; readonly priorIncidents: number };
};

/** One teammate's item, as the `huddle` lane renders it: the SDK's `FederatedItemLite`,
 *  field for field (its `snippet` shortened by the guard). */
export type HuddleItem = Readonly<FederatedItemLite>;

/** Per group, how many of a teammate's items the projection did not keep. */
export type HuddleOmitted = {
  readonly prs: number;
  readonly tickets: number;
  readonly incidents: number;
};

/**
 * The `huddle` lane's payload: a PROJECTION of the SDK's `HuddleBrief`.
 *
 * Each contribution's `peerId` is DROPPED here, not merely left unrendered: it
 * is an opaque federation id, not a name, so no contribution can show it. The
 * reader sees `who`, or "A paired teammate" when `who` is null. (A gateway GAP
 * about an unreachable teammate may still name one by id — gaps are the
 * gateway's own words, rendered as sent; an upstream ask.)
 *
 * `query` is KEPT, unlike every other lane's echo of its own request: the panel
 * sent `{}` and never chose the window, so `query.sinceMs` is the only place
 * the reader learns how far back "recent" reaches. It stays nested as on the wire
 * so the guard is idempotent over its own output - `sanitiseState` re-runs it.
 *
 * BOUNDED, unlike the wire: the gateway sends up to 50 items per teammate per
 * namespace, repeated once per namespace, with 280-character snippets. The guard
 * drops the repeats, keeps each group's newest `HUDDLE_GROUP_MAX` and counts the
 * rest in `omitted`, and shortens snippets — so a team's answer fits the run
 * store's findings budget instead of silently falling back to prose.
 */
export type HuddleFindings = {
  readonly kind: "huddle";
  readonly query: { readonly sinceMs: number };
  readonly contributions: readonly {
    readonly who: HuddleContribution["who"];
    readonly prs: readonly HuddleItem[];
    readonly tickets: readonly HuddleItem[];
    readonly incidents: readonly HuddleItem[];
    readonly omitted: HuddleOmitted;
  }[];
};

/**
 * The per-lane structured payload. ONE ARM PER SLICE: `why` in C8.1,
 * `glossary` and `decisions` in C8.2, the four lanes C8.3 shipped link-less
 * on purpose (`expert`, `impact`, `catchup`, `ownership`) — two of which,
 * `expert` and `catchup`, gained an item-id resolver and clickable evidence
 * in 2026-09-08-a-title-you-can-follow; `impact` and `ownership` stay
 * link-less, having no item id to resolve (see their own comments above);
 * `oncall` in C11.2, whose rows carry their own URLs on the wire; and `huddle`,
 * whose federated items carry neither an item id nor a URL; and `excellence`,
 * whose rows carry service ids and metrics, not item ids.
 *
 * A lane whose arm does not exist yet behaves exactly like a guard rejection —
 * no findings, prose body, and its gaps and provenance still render.
 */
export type LaneFindings =
  | WhyFindings
  | GlossaryFindings
  | DecisionsFindings
  | ExpertFindings
  | ImpactFindings
  | CatchupFindings
  | OwnershipFindings
  | OncallFindings
  | HuddleFindings
  | ExcellenceFindings
  | JanitorFindings;

/**
 * The `janitor` lane's payload: a PROJECTION of the SDK's `JanitorBrief` — whether
 * paired teammates' Nimbus has mentioned a resource id lately.
 *
 * Dropped: each touch's `peerId` (an opaque federation id, not a name),
 * `cleanupAction` (this client never sends one, so it is always null), and
 * `query.resourceRef` (the lane's title already names it). `query.idleDays` is KEPT,
 * nested as on the wire for the guard's idempotence: it is the window the answer
 * is about, and the copy says it rather than assuming the gateway's default.
 */
export type JanitorFindings = {
  readonly kind: "janitor";
  readonly query: { readonly idleDays: JanitorBrief["query"]["idleDays"] };
  readonly idle: boolean;
  readonly proposalSuppressed: boolean;
  readonly peersClear: number;
  readonly peersTouched: readonly {
    readonly who: JanitorPeerTouch["who"];
    readonly lastSeenDaysAgo: JanitorPeerTouch["lastSeenDaysAgo"];
  }[];
};

/**
 * `itemId -> the URL the index holds for it`. Absent id = not resolved (either
 * the id was never asked for, or the gateway had nothing to say about it).
 *
 * Deliberately a SIBLING map, not a `url` field merged onto `ExpertFinding` /
 * `CatchupItem`: a URL is a client-side enrichment of the answer, not part of
 * what the agent said, so folding it into `LaneFindings` would make the element
 * guards in `findings-guards.ts` grow a branch each and re-prove
 * `sanitiseState`'s idempotence for no reason — see `docs/architecture/lane-answers.md`,
 * "What can be linked, and what cannot". The phase's design spec was pruned
 * once C9 shipped and lives on in git history.
 */
export type ItemUrlMap = Readonly<Record<string, string>>;
