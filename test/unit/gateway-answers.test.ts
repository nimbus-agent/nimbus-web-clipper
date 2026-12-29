// @vitest-environment jsdom
// What the current gateway answers: a 400 for an unknown service id, the three
// newer egress source types, and the words that point at the Options page.

import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { fetchDoraMetrics, fetchPreflight } from "../../src/background/deploy-client.ts";
import { handleDeployPreflight, handleServiceBind } from "../../src/background/deploy-handlers.ts";
import { handleDoraMetrics } from "../../src/background/dora-handlers.ts";
import { actionLabel, renderLedger } from "../../src/ledger/ledger-view.ts";
import { mountDeploySection } from "../../src/panel/deploy/deploy-section.ts";
import { renderHeader } from "../../src/panel/panel-view/header.ts";
import {
  actionClass,
  countActions,
  type EgressRow,
  parseEgressWindow,
  partitionRows,
} from "../../src/shared/egress.ts";
import { isDeployPreflightResponse, isDoraMetricsResponse } from "../../src/shared/messages.ts";
import type { ServiceBinding } from "../../src/shared/services.ts";
import { deps, jsonRes, ORIGIN } from "./deploy-handlers/handler-deps.ts";
import { ctx, flush } from "./deploy-section/fixtures.ts";
import { model, row } from "./ledger-view/model.ts";

const GATEWAY = "http://127.0.0.1:7474";

/** The body of the gateway's refusal (`metrics/unknown-service.ts`). */
const UNKNOWN_BODY = {
  error:
    'unknown service "nope" — configured: web; add [metrics.dora.nope] or [ci.service.nope] to nimbus.toml',
};

const answering = (body: unknown, status: number): typeof fetch =>
  (async () => jsonRes(body, status)) as unknown as typeof fetch;

const BOUND: ServiceBinding = {
  product: "github",
  origin: ORIGIN,
  scope: "acme/web",
  serviceId: "nope",
};

describe("the gateway's 400 for an unknown service id", () => {
  test("both public reads call it unknown_service", async () => {
    const f = answering(UNKNOWN_BODY, 400);
    const unknown = { ok: false, reason: "unknown_service" };
    expect(await fetchPreflight(GATEWAY, "nope", "main", f)).toEqual(unknown);
    expect(await fetchDoraMetrics(GATEWAY, "nope", "13w", f)).toEqual(unknown);
  });

  test.each([
    ["another refusal", { error: "since duration must be 1..365 d" }, 400],
    ["a message that only mentions it", { error: "bad request: unknown service" }, 400],
    ["no error text", {}, 400],
    ["a body that is not an object", "unknown service", 400],
    ["the same words with another status", UNKNOWN_BODY, 500],
  ])("%s stays a server error", async (_name, body, status) => {
    const f = answering(body, status);
    const failed = { ok: false, reason: "server_error" };
    expect(await fetchPreflight(GATEWAY, "nope", "main", f)).toEqual(failed);
    expect(await fetchDoraMetrics(GATEWAY, "nope", "13w", f)).toEqual(failed);
  });

  test("the bind form is told the id is unknown, and nothing is saved", async () => {
    const putBinding = vi.fn(async () => undefined);
    const res = await handleServiceBind(
      { kind: "service-bind", binding: BOUND },
      deps({ putBinding, doFetch: answering(UNKNOWN_BODY, 400) }),
    );
    expect(res).toEqual({ kind: "service-bind", ok: false, reason: "unknown_service" });
    expect(putBinding).not.toHaveBeenCalled();
  });

  test("a stored binding whose service was removed says so in the panel", async () => {
    const res = await handleDeployPreflight(
      { kind: "deploy-preflight", product: "github", origin: ORIGIN, scope: "acme/web" },
      deps({ getBindings: async () => [BOUND], doFetch: answering(UNKNOWN_BODY, 400) }),
    );
    expect(res).toEqual({
      kind: "deploy-preflight",
      ok: false,
      reason: "unknown_service",
      serviceId: "nope",
    });
    expect(isDeployPreflightResponse(res)).toBe(true);

    const host = document.createElement("div");
    mountDeploySection(host, ctx, async () => res);
    await flush();
    expect(host.textContent).toContain("Could not evaluate nope — see below.");
    expect(host.textContent).toContain("Your gateway has no service configured under this name.");
  });

  test("the refusal without its service id is not accepted", () => {
    expect(
      isDeployPreflightResponse({
        kind: "deploy-preflight",
        ok: false,
        reason: "unknown_service",
      }),
    ).toBe(false);
  });

  test("the delivery-metrics worker reply carries the reason to the page", async () => {
    const res = await handleDoraMetrics(
      { kind: "dora-metrics", serviceId: "nope", range: "13w" },
      {
        getConnection: async () => ({ origin: GATEWAY, token: "t", label: "l", pairedAt: 1 }),
        doFetch: answering(UNKNOWN_BODY, 400),
      },
    );
    expect(res).toEqual({ kind: "dora-metrics", ok: false, reason: "unknown_service" });
    expect(isDoraMetricsResponse(res, "nope")).toBe(true);
  });
});

function ledgerRow(sourceType: string, over: Partial<EgressRow> = {}): EgressRow {
  return row({ sourceType, sourceId: "laptop", method: "x", ...over });
}

describe("egress source types", () => {
  // The gateway's `EGRESS_SOURCE_TYPES`, less `outcome`, whose rows are never listed.
  test.each([
    "task",
    "prune",
    "session",
    "sync",
    "model",
    "peer",
    "mcp",
    "boot",
    "degraded",
    "http",
    "chatops",
    "browser",
    "tool",
    "registry",
    "iac_cost",
    "clip_fetch",
    "credential",
  ])("%s has a class of its own", (sourceType) => {
    expect(actionClass(ledgerRow(sourceType))).not.toBe("other");
  });

  test.each([
    ["clip_fetch", "PDF download"],
    ["iac_cost", "Infrastructure cost estimate"],
    ["credential", "AWS credential request"],
  ])("%s reads as %s", (sourceType, label) => {
    expect(actionLabel(ledgerRow(sourceType))).toBe(label);
  });

  // The page does not show `method`, so the name has to say which way a share went.
  test.each([
    ["share.http.send", "Share upload"],
    ["share.http.read", "Share download"],
    ["share.replay.step", "Share replay step"],
    ["share.not_yet_invented", "Other (share)"],
  ])("a share row with method %s reads as %s", (method, label) => {
    expect(actionLabel(ledgerRow("share", { method }))).toBe(label);
  });

  test("a share is not this browser's, whatever its source id says", () => {
    const share = ledgerRow("share", { method: "share.http.send" });
    const download = ledgerRow("share", { id: 2, method: "share.http.read", sourceId: null });
    expect(partitionRows([share, download], "laptop")).toEqual({
      ours: [],
      others: [share, download],
      unattributable: [],
    });
  });

  test("a PDF download under this browser's label is this browser's", () => {
    const mine = ledgerRow("clip_fetch", { method: "clip.pdf.fetch" });
    const theirs = ledgerRow("clip_fetch", { id: 2, sourceId: "other-browser" });
    expect(partitionRows([mine, theirs], "laptop")).toEqual({
      ours: [mine],
      others: [theirs],
      unattributable: [],
    });
  });

  test("in All, another browser's PDF download names it and ours names nobody", () => {
    const mine = ledgerRow("clip_fetch", { method: "clip.pdf.fetch" });
    const theirs = ledgerRow("clip_fetch", { id: 2, sourceId: "other-browser" });
    const root = document.createElement("div");
    const partition = partitionRows([mine, theirs], "laptop");
    renderLedger(root, model({ scope: "all", partition, ourLabel: "laptop" }));
    const named = [...root.querySelectorAll(".ledger__client")].map((n) => n.textContent);
    expect(named).toEqual(["other-browser"]);
  });

  test("a run id or session name equal to our label is not this browser", () => {
    const rows = [ledgerRow("iac_cost"), ledgerRow("credential", { id: 2 })];
    expect(partitionRows(rows, "laptop").others).toEqual(rows);
  });

  test("a type from a future gateway is kept, counted and shown by name", () => {
    const future = ledgerRow("not_yet_invented");
    const window = parseEgressWindow({ rows: [future], rowsTotal: 1, rowsTruncated: false });
    expect(window?.rows).toHaveLength(1);
    const partition = partitionRows(window?.rows ?? [], "laptop");
    expect(partition.others).toEqual([future]);
    expect(countActions(partition)).toBe(1);

    const root = document.createElement("div");
    renderLedger(root, model({ scope: "all", partition }));
    expect(root.textContent).toContain("Other (not_yet_invented)");
  });
});

describe("the unrecognised-page advice", () => {
  test("names the section as Options heads it", () => {
    const said = renderHeader(document, { kind: "unrecognised" }).textContent;
    expect(said).toContain("Add this site under Your sites in Options");
    expect(readFileSync("src/options/options.html", "utf8")).toContain("> Your sites</h2>");
  });
});
