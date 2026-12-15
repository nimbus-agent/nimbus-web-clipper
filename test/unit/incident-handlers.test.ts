// test/unit/incident-handlers.test.ts
import { describe, expect, test, vi } from "vitest";
import { INCIDENT_RESPONSE } from "../../scripts/screenshots/gateway-fixtures.ts";
import type { IncidentClientResult } from "../../src/background/incident-client.ts";
import {
  handleIncident,
  handleIncidentsHintDismiss,
  type IncidentDeps,
} from "../../src/background/incident-handlers.ts";
import { type IncidentView, parseIncidentResponseBody } from "../../src/shared/incident.ts";

const CONN = { origin: "http://127.0.0.1:7474", token: "tok", label: "laptop", pairedAt: 1 };
const INCIDENT_URL = "https://acmeco.pagerduty.com/incidents/PT4KHLK";
const RECORD: IncidentView = (() => {
  const record = parseIncidentResponseBody(INCIDENT_RESPONSE);
  if (record === null) throw new Error("fixture record must parse");
  return record;
})();

const GAP = { required: "incidents", granted: ["clip", "briefs"] };

function deps(over: Partial<IncidentDeps> = {}): IncidentDeps {
  return {
    getConnection: async () => CONN,
    getOrigins: async () => [],
    isHintDismissed: async () => false,
    setHintDismissed: async () => undefined,
    get: vi.fn(async (): Promise<IncidentClientResult> => ({ ok: true, record: RECORD })),
    doFetch: vi.fn() as unknown as typeof fetch,
    ...over,
  };
}

describe("handleIncident", () => {
  test.each([
    ["a recognised GitHub PR page", "https://github.com/acme/web/pull/482"],
    ["an unconfigured origin", "https://intranet.example/incidents/PT4KHLK"],
    ["the PagerDuty incident list", "https://acmeco.pagerduty.com/incidents"],
    ["a non-id incident segment", "https://acmeco.pagerduty.com/incidents/new"],
    [
      "a Jira issue, which is not an incident-record trigger",
      "https://acme.atlassian.net/browse/ABC-1",
    ],
    ["a Sentry issue list", "https://acme.sentry.io/issues/"],
    ["the Monte Carlo alert list", "https://getmontecarlo.com/alerts"],
    ["a non-UUID Monte Carlo alert path", "https://getmontecarlo.com/alerts/new"],
    ["a non-URL", "not a url"],
  ])("%s → not_an_incident_page, the gateway is never asked", async (_name, pageUrl) => {
    const d = deps();
    const res = await handleIncident({ kind: "incident", pageUrl }, d);
    expect(res).toEqual({ kind: "incident", ok: false, reason: "not_an_incident_page" });
    expect(d.get).not.toHaveBeenCalled();
  });

  test("no connection → unpaired, the gateway is never asked", async () => {
    const d = deps({ getConnection: async () => null });
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(res).toEqual({ kind: "incident", ok: false, reason: "unpaired" });
    expect(d.get).not.toHaveBeenCalled();
  });

  test("an incident page asks with the recognised resolveUrl and passes the record through", async () => {
    const d = deps();
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(d.get).toHaveBeenCalledWith(CONN.origin, CONN.token, INCIDENT_URL, d.doFetch);
    expect(res).toEqual({ kind: "incident", ok: true, record: RECORD });
  });

  test("a trailing sub-tab is kept in the resolveUrl sent", async () => {
    const d = deps();
    const url = `${INCIDENT_URL}/timeline`;
    await handleIncident({ kind: "incident", pageUrl: url }, d);
    expect(d.get).toHaveBeenCalledWith(CONN.origin, CONN.token, url, d.doFetch);
  });

  test("a Sentry issue sub-page asks with the issue root and passes the record through", async () => {
    const d = deps();
    const res = await handleIncident(
      { kind: "incident", pageUrl: "https://acme.sentry.io/issues/4711/events/abc123/?project=1" },
      d,
    );
    expect(d.get).toHaveBeenCalledWith(
      CONN.origin,
      CONN.token,
      "https://acme.sentry.io/issues/4711/?project=1",
      d.doFetch,
    );
    expect(res).toEqual({ kind: "incident", ok: true, record: RECORD });
  });

  test("a self-hosted Sentry issue is asked about once its origin is configured", async () => {
    const d = deps({
      getOrigins: async () => [{ origin: "https://sentry.corp.example", product: "sentry" }],
    });
    const url = "https://sentry.corp.example/organizations/acme/issues/4711/";
    await handleIncident({ kind: "incident", pageUrl: url }, d);
    expect(d.get).toHaveBeenCalledWith(CONN.origin, CONN.token, url, d.doFetch);
  });

  test("a Monte Carlo alert sub-page asks with the lower-cased alert root (N8.8)", async () => {
    const d = deps();
    const res = await handleIncident(
      {
        kind: "incident",
        pageUrl:
          "https://getmontecarlo.com/alerts/F83867B6-8F25-428B-807C-08518F63384C/details?utm_source=webhook",
      },
      d,
    );
    expect(d.get).toHaveBeenCalledWith(
      CONN.origin,
      CONN.token,
      "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c?utm_source=webhook",
      d.doFetch,
    );
    expect(res).toEqual({ kind: "incident", ok: true, record: RECORD });
  });

  test("a miss passes through with its reason", async () => {
    const d = deps({
      get: vi.fn(
        async (): Promise<IncidentClientResult> => ({
          ok: false,
          reason: "miss",
          miss: "not_indexed",
        }),
      ),
    });
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(res).toEqual({ kind: "incident", ok: false, reason: "miss", miss: "not_indexed" });
  });

  test.each([
    "ambiguous",
    "unsupported",
    "unauthorized",
    "rate_limited",
    "unreachable",
    "timeout",
    "server_error",
    "malformed",
  ] as const)("a client %s passes through", async (reason) => {
    const d = deps({
      get: vi.fn(async (): Promise<IncidentClientResult> => ({ ok: false, reason })),
    });
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(res).toEqual({ kind: "incident", ok: false, reason });
  });

  test.each([true, false])(
    "insufficient_scope labels the gap and reports dismissed=%s — and still asked",
    async (dismissed) => {
      const d = deps({
        isHintDismissed: async () => dismissed,
        get: vi.fn(
          async (): Promise<IncidentClientResult> => ({
            ok: false,
            reason: "insufficient_scope",
            scopeGap: GAP,
          }),
        ),
      });
      const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
      expect(d.get).toHaveBeenCalledTimes(1);
      expect(res).toEqual({
        kind: "incident",
        ok: false,
        reason: "insufficient_scope",
        dismissed,
        scopeGap: { label: "laptop", ...GAP },
      });
    },
  );

  test("insufficient_scope without a gap carries no scopeGap key", async () => {
    const d = deps({
      get: vi.fn(
        async (): Promise<IncidentClientResult> => ({ ok: false, reason: "insufficient_scope" }),
      ),
    });
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(res).toEqual({
      kind: "incident",
      ok: false,
      reason: "insufficient_scope",
      dismissed: false,
    });
    expect(Object.hasOwn(res, "scopeGap")).toBe(false);
  });

  test("an unreadable dismissal pref shows the hint, never server_error", async () => {
    const d = deps({
      isHintDismissed: async () => {
        throw new Error("storage");
      },
      get: vi.fn(
        async (): Promise<IncidentClientResult> => ({ ok: false, reason: "insufficient_scope" }),
      ),
    });
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(res).toEqual({
      kind: "incident",
      ok: false,
      reason: "insufficient_scope",
      dismissed: false,
    });
  });

  test("a rejecting client → server_error", async () => {
    const d = deps({
      get: vi.fn(async (): Promise<IncidentClientResult> => {
        throw new Error("boom");
      }),
    });
    const res = await handleIncident({ kind: "incident", pageUrl: INCIDENT_URL }, d);
    expect(res).toEqual({ kind: "incident", ok: false, reason: "server_error" });
  });
});

describe("handleIncidentsHintDismiss", () => {
  test("persists the dismissal and answers ok", async () => {
    const setHintDismissed = vi.fn(async () => undefined);
    const res = await handleIncidentsHintDismiss(deps({ setHintDismissed }));
    expect(setHintDismissed).toHaveBeenCalledWith(true);
    expect(res).toEqual({ kind: "incidents-hint-dismiss", ok: true });
  });

  test("a failed write answers ok:false instead of rejecting", async () => {
    const setHintDismissed = vi.fn(async () => {
      throw new Error("quota");
    });
    const res = await handleIncidentsHintDismiss(deps({ setHintDismissed }));
    expect(res).toEqual({ kind: "incidents-hint-dismiss", ok: false });
  });
});
