// The ledger rows and model the view tests render.

import type { LedgerModel } from "../../../src/ledger/ledger-view.ts";
import type { EgressRow } from "../../../src/shared/egress.ts";

export function row(over: Partial<EgressRow> = {}): EgressRow {
  return {
    id: 1,
    timestamp: Date.parse("2026-08-20T10:00:00Z"),
    sourceType: "http",
    sourceId: "my-browser",
    destination: "github",
    method: "agents.why",
    payloadSummary: "{}",
    hitlStatus: "not_required",
    resultStatus: "authorized",
    rowHash: "aa",
    prevHash: "bb",
    ...over,
  };
}

export function model(over: Partial<LedgerModel> = {}): LedgerModel {
  return {
    state: "loaded",
    scope: "ours",
    partition: { ours: [row()], others: [], unattributable: [] },
    ourLabel: "my-browser",
    outcomes: new Map(),
    rowsTotal: 1,
    rowsTruncated: false,
    verdict: null,
    nowMs: Date.parse("2026-08-20T12:00:00Z"),
    ...over,
  } as LedgerModel;
}
