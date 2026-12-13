// @vitest-environment jsdom
// test/unit/incident-section.test.ts
import { describe, expect, test, vi } from "vitest";
import { INCIDENT_RESPONSE } from "../../scripts/screenshots/gateway-fixtures.ts";
import {
  type IncidentCtx,
  mountIncidentSection,
  unmountIncidentSection,
} from "../../src/panel/incident/incident-section.ts";
import { type IncidentView, parseIncidentResponseBody } from "../../src/shared/incident.ts";

const RECORD = parseIncidentResponseBody(INCIDENT_RESPONSE) as IncidentView;

const ctx: IncidentCtx = {
  origin: "https://acme.pagerduty.com",
  product: "pagerduty",
  ref: "Q1ABC23",
  pageUrl: "https://acme.pagerduty.com/incidents/Q1ABC23",
};
const flush = () => new Promise((r) => setTimeout(r, 0));

const okReply = { kind: "incident", ok: true, record: RECORD };
const notIndexed = { kind: "incident", ok: false, reason: "miss", miss: "not_indexed" };
const scopeReply = {
  kind: "incident",
  ok: false,
  reason: "insufficient_scope",
  dismissed: false,
};

/** A `send` that answers incident requests with `reply` and dismisses with `dismiss`. */
function stubSend(reply: unknown, dismiss: unknown = { kind: "incidents-hint-dismiss", ok: true }) {
  return vi.fn(async (msg: unknown) => {
    const kind = (msg as { kind?: unknown }).kind;
    return kind === "incidents-hint-dismiss" ? dismiss : reply;
  });
}

function incidentCalls(send: ReturnType<typeof vi.fn>): unknown[] {
  return send.mock.calls
    .map((c) => c[0])
    .filter((m) => (m as { kind?: unknown }).kind === "incident");
}

describe("mountIncidentSection", () => {
  test("sends one request with the page URL, shows loading, then the record", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountIncidentSection(host, ctx, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ kind: "incident", pageUrl: ctx.pageUrl });
    expect(host.textContent).toContain("Incident record");
    expect(host.textContent).toMatch(/Asking Nimbus/);
    await flush();
    expect(host.querySelector(".nimbus-incident")).not.toBeNull();
    expect(host.textContent).not.toMatch(/Asking Nimbus/);
  });

  test("renders relative times against the injected clock", async () => {
    const host = document.createElement("div");
    const now = vi.fn(() => RECORD.assembledAtMs + 60_000);
    mountIncidentSection(host, ctx, stubSend(okReply), now);
    await flush();
    expect(now).toHaveBeenCalled();
    expect(host.querySelector(".nimbus-incident")).not.toBeNull();
  });

  test("same origin/product/ref on a different page URL sends nothing", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountIncidentSection(host, ctx, send);
    await flush();
    mountIncidentSection(host, { ...ctx, pageUrl: `${ctx.pageUrl}/timeline` }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".nimbus-incident")).not.toBeNull();
  });

  test("a different ref asks again", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountIncidentSection(host, ctx, send);
    await flush();
    mountIncidentSection(
      host,
      { ...ctx, ref: "Q9XYZ99", pageUrl: "https://acme.pagerduty.com/incidents/Q9XYZ99" },
      send,
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({
      kind: "incident",
      pageUrl: "https://acme.pagerduty.com/incidents/Q9XYZ99",
    });
  });

  test("not_indexed, then an item id arrives: exactly one re-ask, then the latch holds", async () => {
    const host = document.createElement("div");
    const send = stubSend(notIndexed);
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/isn't in your index yet/);
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    expect(send).toHaveBeenCalledTimes(2);
    await flush();
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    mountIncidentSection(host, { ...ctx, itemId: "i2" }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("an item id synced while the first ask is pending re-asks once when not_indexed lands", async () => {
    const host = document.createElement("div");
    let resolveFirst: (v: unknown) => void = () => undefined;
    let n = 0;
    const send = vi.fn((msg: unknown) => {
      if ((msg as { kind?: unknown }).kind !== "incident") {
        return Promise.resolve({ kind: "incidents-hint-dismiss", ok: true });
      }
      n += 1;
      return n === 1
        ? new Promise<unknown>((r) => {
            resolveFirst = r;
          })
        : Promise.resolve(notIndexed);
    });
    mountIncidentSection(host, ctx, send);
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    expect(incidentCalls(send)).toHaveLength(1);
    resolveFirst(notIndexed);
    await flush();
    expect(incidentCalls(send)).toHaveLength(2);
    await flush();
    expect(incidentCalls(send)).toHaveLength(2);
  });

  test("an item id present from the first ask never re-asks on not_indexed", async () => {
    const host = document.createElement("div");
    const send = stubSend(notIndexed);
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("a miss other than not_indexed never re-asks when an item id arrives", async () => {
    const host = document.createElement("div");
    const send = stubSend({ kind: "incident", ok: false, reason: "miss", miss: "not_assembled" });
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(host.textContent).toContain("No incident record is assembled for this alert.");
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("a key change resets the latch", async () => {
    const host = document.createElement("div");
    const send = stubSend(notIndexed);
    mountIncidentSection(host, ctx, send);
    await flush();
    mountIncidentSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    const other = { ...ctx, ref: "Q9XYZ99" };
    mountIncidentSection(host, other, send);
    await flush();
    mountIncidentSection(host, { ...other, itemId: "i9" }, send);
    expect(incidentCalls(send)).toHaveLength(4);
  });

  test("an unsupported answer leaves an empty host and a remount does not re-ask", async () => {
    const host = document.createElement("div");
    const send = stubSend({ kind: "incident", ok: false, reason: "unsupported" });
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(host.childElementCount).toBe(0);
    expect(host.textContent).not.toContain("Incident record");
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
  });

  test("a dismissed scope refusal renders nothing", async () => {
    const host = document.createElement("div");
    const send = stubSend({ ...scopeReply, dismissed: true });
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(host.childElementCount).toBe(0);
  });

  test("a dismiss click sends incidents-hint-dismiss, empties the host, and a remount does not re-ask", async () => {
    const host = document.createElement("div");
    const send = stubSend(scopeReply);
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(host.textContent).toContain("The incident record needs a separate grant.");
    host.querySelector<HTMLButtonElement>(".nimbus-prereview__dismiss")?.click();
    expect(send).toHaveBeenLastCalledWith({ kind: "incidents-hint-dismiss" });
    await flush();
    expect(host.childElementCount).toBe(0);
    expect(host.className).toBe("");
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(incidentCalls(send)).toHaveLength(1);
    expect(host.childElementCount).toBe(0);
  });

  test("a dismiss the worker could not save keeps the hint visible", async () => {
    const host = document.createElement("div");
    const send = stubSend(scopeReply, { kind: "incidents-hint-dismiss", ok: false });
    mountIncidentSection(host, ctx, send);
    await flush();
    host.querySelector<HTMLButtonElement>(".nimbus-prereview__dismiss")?.click();
    await flush();
    expect(host.querySelector(".nimbus-prereview__dismiss")).not.toBeNull();
  });

  test("a rejected dismiss keeps the hint visible", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async (msg: unknown) => {
      if ((msg as { kind?: unknown }).kind === "incidents-hint-dismiss") {
        throw new Error("channel closed");
      }
      return scopeReply;
    });
    mountIncidentSection(host, ctx, send);
    await flush();
    host.querySelector<HTMLButtonElement>(".nimbus-prereview__dismiss")?.click();
    await flush();
    expect(host.querySelector(".nimbus-prereview__dismiss")).not.toBeNull();
  });

  test("a reply the guard rejects reads as malformed", async () => {
    const host = document.createElement("div");
    mountIncidentSection(host, ctx, stubSend({ kind: "incident", ok: "yes" }));
    await flush();
    expect(host.textContent).toMatch(/couldn't read this record/);
  });

  test("a rejected send reads as unreachable", async () => {
    const host = document.createElement("div");
    const send = vi.fn(() => Promise.reject(new Error("channel closed")));
    mountIncidentSection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/Couldn't connect to Nimbus/);
  });
});

describe("unmountIncidentSection", () => {
  test("empties the host and drops a late answer", async () => {
    const host = document.createElement("div");
    let resolve: (v: unknown) => void = () => undefined;
    const send = vi.fn(() => new Promise<unknown>((r) => (resolve = r)));
    mountIncidentSection(host, ctx, send);
    unmountIncidentSection(host);
    expect(host.childElementCount).toBe(0);
    resolve(okReply);
    await flush();
    expect(host.childElementCount).toBe(0);
  });

  test("a late answer for a replaced key is dropped", async () => {
    const host = document.createElement("div");
    const resolvers: ((v: unknown) => void)[] = [];
    const send = vi.fn(() => new Promise<unknown>((r) => resolvers.push(r)));
    mountIncidentSection(host, ctx, send);
    mountIncidentSection(host, { ...ctx, ref: "Q9XYZ99" }, send);
    resolvers[0]?.({ kind: "incident", ok: false, reason: "server_error" });
    await flush();
    expect(host.textContent).toMatch(/Asking Nimbus/);
    resolvers[1]?.(okReply);
    await flush();
    expect(host.querySelector(".nimbus-incident")).not.toBeNull();
  });

  test("after unmount the same ctx mounts afresh and asks again", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountIncidentSection(host, ctx, send);
    await flush();
    unmountIncidentSection(host);
    mountIncidentSection(host, ctx, send);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
