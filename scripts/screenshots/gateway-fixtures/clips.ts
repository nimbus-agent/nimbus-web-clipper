// Canned replies for pairing, clip ingest, resolve, fetch, related and the item-id lookup.

import { ONE_DAY_MS, ONE_WEEK_MS } from "./agent-runs.ts";

export interface PairConfirmResponse {
  readonly token: string;
  readonly label: string;
}

export interface ClipIngestResponse {
  readonly id: string;
  readonly status: "created" | "updated";
}

/**
 * The WIRE shape of a related hit — deliberately NOT `RelatedHit` from
 * `src/shared/types.ts`. That is the CLIENT type, which carries `modifiedAt`
 * (camelCase) because `gateway-client.ts` renames it at the HTTP boundary.
 * The mock stands in for the gateway, so it must speak `modified_at`.
 *
 * Typing this against the client shape was a real defect: both new fields are
 * optional there, so the fixture omitted them and the panel correctly rendered
 * no kind chip and no freshness line — leaving an e2e for those rows asserting
 * nothing at all.
 */
export interface RelatedHitWire {
  readonly id: string;
  readonly title: string;
  readonly service: string;
  readonly type: string;
  readonly snippet: string;
  readonly url: string | null;
  readonly modified_at: number;
}

export interface RelatedResponse {
  readonly items: readonly RelatedHitWire[];
}

/** A clearly-fake token — never a real secret. */
export const PAIR_CONFIRM: PairConfirmResponse = {
  token: "mock-bearer-token-not-a-real-secret",
  label: "Mock Device",
};

export const CLIP_INGEST: ClipIngestResponse = {
  id: "clip_mock_0001",
  status: "created",
};

/** `GET /v1/items/resolve` — the contracted resolve route (Nimbus gateway). */
export const RESOLVE_FIXTURE = {
  found: true,
  matchKind: "exact",
  item: {
    id: "gh-pr-482",
    service: "github",
    type: "pr",
    title: "Cache the readability pass",
    url: "https://github.com/acme/web/pull/482",
    // Fixed, not Date.now(): this fixture is never actually rendered in a
    // screenshot (capture.ts injects the panel at http://127.0.0.1:8765/sample,
    // which `recognise()` classifies as unknown-host, so no resolve call ever
    // fires) — it exists as the wire-shape record `mock-gateway.test.ts` asserts
    // against. A fixed literal keeps that record stable; a live Date.now() would
    // make the asserted fixture drift by a day every day, which is the opposite
    // of what a pinned test fixture should do.
    modified_at: 1_700_000_000_000,
    // The page's own branch (gateway v10.13.0+), which the deploy verdict sends
    // as `target_ref`. Load-bearing for `deploy-bind`, `deploy-verdict` and
    // `deploy-risk` (deploy-readiness.e2e.ts): their PR page resolves to this
    // default answer, and their bindings name no default branch — without it
    // the CI check would be unchecked (`refBasis: "none"`) and no verdict would
    // read "Clear to deploy".
    branch: "main",
  },
} as const;

/**
 * `GET /v1/items/resolve-file` — C7's proposed forge-file probe (not shipped
 * upstream yet; see `GATEWAY_PATHS.resolveFile`'s own doc comment). Mirrors the
 * wire shape `resolveFile` (gateway-client.ts) parses: `{ ok: true, path }` on a
 * hit, `{ ok: false, reason, repo }` on a miss. Never rendered in a screenshot
 * for the same reason RESOLVE_FIXTURE isn't — the sample page's product is
 * unknown-host — so this exists purely as the pinned wire-shape record
 * `mock-gateway.test.ts` asserts against and the default a scenario-free call
 * gets.
 */
export const RESOLVE_FILE_FIXTURE = { ok: true, path: "src/a.ts" } as const;

/**
 * The two miss reasons `FileMissReason` (src/shared/types.ts) closes over, each
 * as its own fixture so a scenario can key either one to a coordinate and make
 * both reachable — the panel renders a different sentence per reason, and a
 * harness that could only ever produce one would leave the other unexercised.
 */
export const RESOLVE_FILE_MISS_UNTRACKED = {
  ok: false,
  reason: "remote_not_tracked",
  repo: "acme/web",
} as const;

export const RESOLVE_FILE_MISS_NOT_INDEXED = {
  ok: false,
  reason: "file_not_indexed",
  repo: "acme/web",
} as const;

/**
 * `POST /v1/items/fetch` — the contracted targeted-fetch route. The mock imitates
 * the gateway's WIRE format here, so `status`/`itemId` are correct — unlike
 * everywhere else in `src/`, which speaks the client's own camelCase vocabulary
 * after `gateway-client.ts` translates it at the boundary.
 *
 * A fixed literal, never generated: this fixture drives reproducible Playwright
 * screenshots, and a live id would make the asserted response drift between runs.
 */
export const FETCH_FIXTURE = {
  status: "indexed",
  itemId: "gh-pr-482",
} as const;

/**
 * `GET /v1/items/resolve-ids` row — the wire shape `resolveItemIds`
 * (gateway-client.ts) parses. That client reads `id` and `url` only and
 * ignores the rest, but this fixture carries every field the real route
 * sends (`service`, `type`, `title`, `modified_at`) so it stays a faithful
 * stand-in rather than a client-shaped mock.
 */
export interface ResolveIdsRowWire {
  readonly id: string;
  readonly service: string;
  readonly type: string;
  readonly title: string;
  readonly url: string | null;
  readonly modified_at: number;
}

/**
 * Resolves ONLY the `github:acme/web#482` id — the billing-service item
 * {@link AGENT_RUN_DONE_CATCHUP} carries. The checkout-service item's id
 * (`jira:PLAT-91`) is deliberately ABSENT, not present with a `null` url: an
 * unindexed id and an indexed item with no url are different facts upstream
 * and both mean "no link" here (design spec §4), and this fixture proves both
 * read correctly off the SAME response — one item becomes a link, its sibling
 * stays plain text — rather than each needing its own scenario.
 */
export const RESOLVE_IDS_CATCHUP_HIT: readonly ResolveIdsRowWire[] = [
  {
    id: "github:acme/web#482",
    service: "github",
    type: "pull_request",
    title: "Cache the readability pass",
    url: "https://github.com/acme/web/pull/482",
    modified_at: 1_700_000_000_000 - ONE_DAY_MS,
  },
];

export const RELATED: RelatedResponse = {
  items: [
    {
      id: "n_001",
      title: "Designing local-first software",
      service: "web",
      type: "page",
      snippet: "Seven ideas for software that keeps your data on your own machine…",
      url: "https://www.inkandswitch.com/local-first/",
      modified_at: 1_700_000_000_000,
    },
    {
      id: "n_002",
      title: "Note — hybrid retrieval tradeoffs",
      service: "note",
      type: "note",
      snippet: "When re-ranking dense + keyword results beats either alone…",
      url: null,
      modified_at: 1_700_000_000_000 - ONE_DAY_MS,
    },
    {
      id: "n_003",
      title: "Readability.js internals",
      service: "web",
      type: "page",
      snippet: "How the article extractor scores DOM nodes to find the main content…",
      url: "https://github.com/mozilla/readability",
      modified_at: 1_700_000_000_000 - ONE_WEEK_MS,
    },
  ],
};
