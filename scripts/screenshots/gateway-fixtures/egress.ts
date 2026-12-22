// The canned egress ledger.

import { PAIR_CONFIRM } from "./clips.ts";

/**
 * Per-test overrides for the mock. Every field is optional and falls back to the
 * canned fixture, so the screenshot script needs no scenario at all.
 *
 * A plain object passed at construction — NOT a control endpoint mutating a
 * running server. A control endpoint would make each test's meaning depend on
 * what ran before it, which is the standard way a browser suite becomes flaky.
 */
/**
 * A ledger window as `GET /v1/egress` returns it: newest first, with the totals
 * counted over the whole window rather than derived from this page.
 *
 * The four rows are deliberately one of each shape the Activity page has to
 * tell apart — an agent run this browser caused, an agent run another client
 * caused, a targeted fetch nothing can attribute yet (the gateway hardcodes
 * `sourceId: null` for those), and a scheduled background sync nobody asked for.
 */
export const EGRESS_WINDOW = {
  rows: [
    {
      // The outcome marker for the targeted fetch below. Higher id, so a
      // newest-first read hands it over BEFORE the row it describes — which is
      // exactly the ordering the page has to cope with.
      id: 5,
      timestamp: 1_755_600_500_000,
      sourceType: "outcome",
      sourceId: "c3".repeat(32),
      destination: "github",
      method: "items.fetch.outcome",
      payloadSummary: '{"status":"indexed","itemId":"github:acme/web#482"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "e5".repeat(32),
      prevHash: "d4".repeat(32),
    },
    {
      id: 4,
      timestamp: 1_755_600_000_000,
      sourceType: "sync",
      sourceId: null,
      destination: "slack",
      method: "sync.run",
      payloadSummary: '{"method":"sync.run"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "d4".repeat(32),
      prevHash: "c3".repeat(32),
    },
    {
      id: 3,
      timestamp: 1_755_599_000_000,
      sourceType: "sync",
      sourceId: null,
      destination: "github",
      method: "items.fetch",
      payloadSummary: '{"method":"items.fetch"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "c3".repeat(32),
      prevHash: "b2".repeat(32),
    },
    {
      id: 2,
      timestamp: 1_755_598_000_000,
      sourceType: "http",
      sourceId: "nimbus-editor",
      destination: "jira",
      method: "agents.impact",
      payloadSummary: '{"agent":"impact"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "b2".repeat(32),
      prevHash: "a1".repeat(32),
    },
    {
      id: 1,
      timestamp: 1_755_597_000_000,
      sourceType: "http",
      // The SAME label the harness pairs with, not a second hardcoded string:
      // `partitionRows` matches on exact label, so a fixture that invented its
      // own would put every row in "other clients" and quietly prove nothing.
      sourceId: PAIR_CONFIRM.label,
      destination: "github",
      method: "agents.why",
      payloadSummary: '{"agent":"why"}',
      hitlStatus: "not_required",
      resultStatus: "authorized",
      rowHash: "a1".repeat(32),
      prevHash: "00".repeat(32),
    },
  ],
  rowsTotal: 5,
  rowsTruncated: false,
} as const;

export const EGRESS_HEAD = { head: "e5".repeat(32), count: 5 } as const;

/** The gateway's own verdict vocabulary — `ok`/`verifiedRows`, not a re-spelling. */
export const EGRESS_VERIFY = { ok: true, verifiedRows: 5 } as const;

export const EGRESS_PROVE = {
  digest: "ab".repeat(32),
  sigB64: "c2lnbmF0dXJl",
  pubkeyB64: "cHVibGlja2V5",
  rowsTotal: 5,
  rowsTruncated: false,
} as const;
