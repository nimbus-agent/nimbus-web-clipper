// Guards for the pre-review and incident-record messages.

import { describe, expect, it } from "vitest";
import {
  INCIDENT_RESPONSE,
  PREREVIEW_BRIEF,
} from "../../../scripts/screenshots/gateway-fixtures.ts";
import { parseIncidentResponseBody } from "../../../src/shared/incident.ts";
import {
  isIncidentRequest,
  isIncidentResponse,
  isIncidentsHintDismissRequest,
  isIncidentsHintDismissResponse,
  isPrereviewDismissRequest,
  isPrereviewDismissResponse,
  isPrereviewRequest,
  isPrereviewResponse,
} from "../../../src/shared/messages.ts";

describe("N8.1 pre-review messages", () => {
  const brief = JSON.parse(JSON.stringify(PREREVIEW_BRIEF)) as Record<string, unknown>;
  const gap = { label: "laptop", required: "prereview", granted: ["clip"] };

  it("isPrereviewRequest wants a non-empty, bounded pageUrl", () => {
    expect(
      isPrereviewRequest({ kind: "prereview", pageUrl: "https://github.com/a/b/pull/1" }),
    ).toBe(true);
    expect(isPrereviewRequest({ kind: "prereview", pageUrl: "" })).toBe(false);
    expect(isPrereviewRequest({ kind: "prereview", pageUrl: 1 })).toBe(false);
    expect(isPrereviewRequest({ kind: "prereview" })).toBe(false);
    expect(
      isPrereviewRequest({ kind: "prereview", pageUrl: `https://x/${"a".repeat(8192)}` }),
    ).toBe(false);
    expect(isPrereviewRequest({ kind: "prereview", pageUrl: "x".repeat(8192) })).toBe(true);
    expect(isPrereviewRequest(null)).toBe(false);
  });

  it("isPrereviewDismissRequest / Response", () => {
    expect(isPrereviewDismissRequest({ kind: "prereview-dismiss" })).toBe(true);
    expect(isPrereviewDismissRequest({ kind: "prereview" })).toBe(false);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss", ok: true })).toBe(true);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss", ok: false })).toBe(true);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss", ok: "yes" })).toBe(false);
    expect(isPrereviewDismissResponse({ kind: "prereview-dismiss" })).toBe(false);
    expect(isPrereviewDismissResponse(null)).toBe(false);
  });

  it("accepts each well-formed response arm", () => {
    expect(isPrereviewResponse({ kind: "prereview", ok: true, brief })).toBe(true);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "unresolved",
        miss: "ambiguous",
      }),
    ).toBe(true);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: gap,
      }),
    ).toBe(true);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: false,
      }),
    ).toBe(true);
    for (const reason of [
      "not_a_pr_page",
      "unpaired",
      "unsupported",
      "unauthorized",
      "rate_limited",
      "unreachable",
      "timeout",
      "server_error",
      "malformed",
    ]) {
      expect(isPrereviewResponse({ kind: "prereview", ok: false, reason })).toBe(true);
    }
  });

  it("rejects malformed responses", () => {
    expect(isPrereviewResponse({ kind: "prereview", ok: false, reason: "nope" })).toBe(false);
    expect(
      isPrereviewResponse({ kind: "prereview", ok: false, reason: "unresolved", miss: "gone" }),
    ).toBe(false);
    expect(isPrereviewResponse({ kind: "prereview", ok: false, reason: "unresolved" })).toBe(false);
    expect(
      isPrereviewResponse({ kind: "prereview", ok: true, brief: { ...brief, agentVersion: 2 } }),
    ).toBe(false);
    expect(isPrereviewResponse({ kind: "prereview", ok: true })).toBe(false);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: "yes",
      }),
    ).toBe(false);
    expect(
      isPrereviewResponse({ kind: "prereview", ok: false, reason: "insufficient_scope" }),
    ).toBe(false);
    expect(
      isPrereviewResponse({
        kind: "prereview",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: { label: "laptop", required: ["prereview"], granted: [] },
      }),
    ).toBe(false);
    expect(isPrereviewResponse({ kind: "prereview", ok: "yes", reason: "timeout" })).toBe(false);
    expect(isPrereviewResponse({ kind: "deploy-preflight", ok: false, reason: "timeout" })).toBe(
      false,
    );
    expect(isPrereviewResponse(null)).toBe(false);
  });
});

describe("N8.2 incident-record messages", () => {
  // The VIEW crosses the message boundary, not the gateway's raw record.
  const record = JSON.parse(JSON.stringify(parseIncidentResponseBody(INCIDENT_RESPONSE))) as Record<
    string,
    unknown
  >;
  const gap = { label: "laptop", required: "incidents", granted: ["clip"] };

  it("isIncidentRequest wants a non-empty, bounded pageUrl", () => {
    expect(
      isIncidentRequest({ kind: "incident", pageUrl: "https://acmeco.pagerduty.com/incidents/P1" }),
    ).toBe(true);
    expect(isIncidentRequest({ kind: "incident", pageUrl: "" })).toBe(false);
    expect(isIncidentRequest({ kind: "incident", pageUrl: 1 })).toBe(false);
    expect(isIncidentRequest({ kind: "incident" })).toBe(false);
    expect(isIncidentRequest({ kind: "incident", pageUrl: "x".repeat(8193) })).toBe(false);
    expect(isIncidentRequest({ kind: "incident", pageUrl: "x".repeat(8192) })).toBe(true);
    expect(isIncidentRequest({ kind: "prereview", pageUrl: "https://x/" })).toBe(false);
    expect(isIncidentRequest(null)).toBe(false);
  });

  it("isIncidentsHintDismissRequest / Response", () => {
    expect(isIncidentsHintDismissRequest({ kind: "incidents-hint-dismiss" })).toBe(true);
    expect(isIncidentsHintDismissRequest({ kind: "prereview-dismiss" })).toBe(false);
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss", ok: true })).toBe(true);
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss", ok: false })).toBe(
      true,
    );
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss", ok: "yes" })).toBe(
      false,
    );
    expect(isIncidentsHintDismissResponse({ kind: "incidents-hint-dismiss" })).toBe(false);
    expect(isIncidentsHintDismissResponse(null)).toBe(false);
  });

  it("accepts each well-formed response arm", () => {
    expect(isIncidentResponse({ kind: "incident", ok: true, record })).toBe(true);
    for (const miss of ["not_indexed", "unresolvable_url", "not_a_trigger", "not_assembled"]) {
      expect(isIncidentResponse({ kind: "incident", ok: false, reason: "miss", miss })).toBe(true);
    }
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: gap,
      }),
    ).toBe(true);
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: false,
      }),
    ).toBe(true);
    for (const reason of [
      "not_an_incident_page",
      "unpaired",
      "ambiguous",
      "unsupported",
      "unauthorized",
      "rate_limited",
      "unreachable",
      "timeout",
      "server_error",
      "malformed",
    ]) {
      expect(isIncidentResponse({ kind: "incident", ok: false, reason })).toBe(true);
    }
  });

  it("rejects malformed responses", () => {
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "nope" })).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "not_a_pr_page" })).toBe(
      false,
    );
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "miss", miss: "gone" })).toBe(
      false,
    );
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "miss" })).toBe(false);
    expect(
      isIncidentResponse({ kind: "incident", ok: true, record: { ...record, status: "paused" } }),
    ).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: true })).toBe(false);
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: "yes",
      }),
    ).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: false, reason: "insufficient_scope" })).toBe(
      false,
    );
    expect(
      isIncidentResponse({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed: true,
        scopeGap: { label: "laptop", required: ["incidents"], granted: [] },
      }),
    ).toBe(false);
    expect(isIncidentResponse({ kind: "incident", ok: "yes", reason: "timeout" })).toBe(false);
    expect(isIncidentResponse({ kind: "prereview", ok: false, reason: "timeout" })).toBe(false);
    expect(isIncidentResponse(null)).toBe(false);
  });
});
