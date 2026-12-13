// @vitest-environment jsdom
// test/unit/prereview-section.test.ts
import { describe, expect, test, vi } from "vitest";
import { PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import {
  mountPrereviewSection,
  type PrereviewCtx,
  unmountPrereviewSection,
} from "../../src/panel/prereview/prereview-section.ts";

const ctx: PrereviewCtx = {
  origin: "https://github.com",
  product: "github",
  ref: "acme/web#7",
  pageUrl: "https://github.com/acme/web/pull/7",
};
const flush = () => new Promise((r) => setTimeout(r, 0));

const okReply = { kind: "prereview", ok: true, brief: PREREVIEW_BRIEF };
const notIndexed = { kind: "prereview", ok: false, reason: "unresolved", miss: "not_indexed" };
const scopeReply = {
  kind: "prereview",
  ok: false,
  reason: "insufficient_scope",
  dismissed: false,
};

/** A `send` that answers prereview requests with `reply` and dismisses with `dismiss`. */
function stubSend(reply: unknown, dismiss: unknown = { kind: "prereview-dismiss", ok: true }) {
  return vi.fn(async (msg: unknown) => {
    const kind = (msg as { kind?: unknown }).kind;
    return kind === "prereview-dismiss" ? dismiss : reply;
  });
}

function prereviewCalls(send: ReturnType<typeof vi.fn>): unknown[] {
  return send.mock.calls
    .map((c) => c[0])
    .filter((m) => (m as { kind?: unknown }).kind === "prereview");
}

describe("mountPrereviewSection", () => {
  test("sends one request with the page URL, shows loading, then the brief", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountPrereviewSection(host, ctx, send);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({ kind: "prereview", pageUrl: ctx.pageUrl });
    expect(host.textContent).toContain("Pre-review");
    expect(host.textContent).toMatch(/Asking Nimbus/);
    await flush();
    expect(host.querySelector(".nimbus-prereview")).not.toBeNull();
    expect(host.textContent).not.toMatch(/Asking Nimbus/);
  });

  test("same origin/product/ref on a different page URL (/files) sends nothing", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountPrereviewSection(host, ctx, send);
    await flush();
    mountPrereviewSection(host, { ...ctx, pageUrl: `${ctx.pageUrl}/files` }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.querySelector(".nimbus-prereview")).not.toBeNull();
  });

  test("a different ref asks again", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountPrereviewSection(host, ctx, send);
    await flush();
    mountPrereviewSection(
      host,
      { ...ctx, ref: "acme/web#8", pageUrl: "https://github.com/acme/web/pull/8" },
      send,
    );
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith({
      kind: "prereview",
      pageUrl: "https://github.com/acme/web/pull/8",
    });
  });

  test("not_indexed, then an item id arrives: exactly one re-ask, then the latch holds", async () => {
    const host = document.createElement("div");
    const send = stubSend(notIndexed);
    mountPrereviewSection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/isn't in your index yet/);
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    expect(send).toHaveBeenCalledTimes(2);
    await flush();
    // The re-ask answered not_indexed again — still no third request.
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    mountPrereviewSection(host, { ...ctx, itemId: "i2" }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(2);
  });

  test("an item id synced while the first ask is pending re-asks once when not_indexed lands", async () => {
    const host = document.createElement("div");
    let resolveFirst: (v: unknown) => void = () => undefined;
    let n = 0;
    const send = vi.fn((msg: unknown) => {
      if ((msg as { kind?: unknown }).kind !== "prereview") {
        return Promise.resolve({ kind: "prereview-dismiss", ok: true });
      }
      n += 1;
      return n === 1
        ? new Promise<unknown>((r) => {
            resolveFirst = r;
          })
        : Promise.resolve(notIndexed);
    });
    mountPrereviewSection(host, ctx, send);
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    expect(prereviewCalls(send)).toHaveLength(1);
    resolveFirst(notIndexed);
    await flush();
    expect(prereviewCalls(send)).toHaveLength(2);
    await flush();
    expect(prereviewCalls(send)).toHaveLength(2);
  });

  test("an item id present from the first ask never re-asks on not_indexed", async () => {
    const host = document.createElement("div");
    const send = stubSend(notIndexed);
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("an item id arriving while the first answer is still pending does not re-ask", async () => {
    const host = document.createElement("div");
    const send = vi.fn(() => new Promise<unknown>(() => undefined));
    mountPrereviewSection(host, ctx, send);
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    expect(send).toHaveBeenCalledTimes(1);
  });

  test("a key change resets the latch", async () => {
    const host = document.createElement("div");
    const send = stubSend(notIndexed);
    mountPrereviewSection(host, ctx, send);
    await flush();
    mountPrereviewSection(host, { ...ctx, itemId: "i1" }, send);
    await flush();
    const other = { ...ctx, ref: "acme/web#8" };
    mountPrereviewSection(host, other, send);
    await flush();
    mountPrereviewSection(host, { ...other, itemId: "i9" }, send);
    expect(prereviewCalls(send)).toHaveLength(4);
  });

  test("an unsupported answer leaves an empty host and a remount does not re-ask", async () => {
    const host = document.createElement("div");
    const send = stubSend({ kind: "prereview", ok: false, reason: "unsupported" });
    mountPrereviewSection(host, ctx, send);
    await flush();
    expect(host.childElementCount).toBe(0);
    expect(host.textContent).not.toContain("Pre-review");
    mountPrereviewSection(host, ctx, send);
    await flush();
    expect(send).toHaveBeenCalledTimes(1);
    expect(host.childElementCount).toBe(0);
  });

  test("a dismissed scope refusal renders nothing", async () => {
    const host = document.createElement("div");
    const send = stubSend({ ...scopeReply, dismissed: true });
    mountPrereviewSection(host, ctx, send);
    await flush();
    expect(host.childElementCount).toBe(0);
  });

  test("a dismiss click sends prereview-dismiss, empties the host, and a remount does not re-ask", async () => {
    const host = document.createElement("div");
    const send = stubSend(scopeReply);
    mountPrereviewSection(host, ctx, send);
    await flush();
    host.querySelector<HTMLButtonElement>(".nimbus-prereview__dismiss")?.click();
    expect(send).toHaveBeenLastCalledWith({ kind: "prereview-dismiss" });
    await flush();
    expect(host.childElementCount).toBe(0);
    expect(host.className).toBe("");
    mountPrereviewSection(host, ctx, send);
    await flush();
    expect(prereviewCalls(send)).toHaveLength(1);
    expect(host.childElementCount).toBe(0);
  });

  test("a dismiss the worker could not save keeps the hint visible", async () => {
    const host = document.createElement("div");
    const send = stubSend(scopeReply, { kind: "prereview-dismiss", ok: false });
    mountPrereviewSection(host, ctx, send);
    await flush();
    host.querySelector<HTMLButtonElement>(".nimbus-prereview__dismiss")?.click();
    await flush();
    expect(host.querySelector(".nimbus-prereview__dismiss")).not.toBeNull();
  });

  test("a rejected dismiss keeps the hint visible", async () => {
    const host = document.createElement("div");
    const send = vi.fn(async (msg: unknown) => {
      if ((msg as { kind?: unknown }).kind === "prereview-dismiss") {
        throw new Error("channel closed");
      }
      return scopeReply;
    });
    mountPrereviewSection(host, ctx, send);
    await flush();
    host.querySelector<HTMLButtonElement>(".nimbus-prereview__dismiss")?.click();
    await flush();
    expect(host.querySelector(".nimbus-prereview__dismiss")).not.toBeNull();
  });

  test("a reply the guard rejects reads as malformed", async () => {
    const host = document.createElement("div");
    mountPrereviewSection(host, ctx, stubSend({ kind: "prereview", ok: "yes" }));
    await flush();
    expect(host.textContent).toMatch(/couldn't read the gateway's answer/);
  });

  test("a rejected send reads as unreachable", async () => {
    const host = document.createElement("div");
    const send = vi.fn(() => Promise.reject(new Error("channel closed")));
    mountPrereviewSection(host, ctx, send);
    await flush();
    expect(host.textContent).toMatch(/Couldn't connect to Nimbus/);
  });
});

describe("unmountPrereviewSection", () => {
  test("empties the host and drops a late answer", async () => {
    const host = document.createElement("div");
    let resolve: (v: unknown) => void = () => undefined;
    const send = vi.fn(() => new Promise<unknown>((r) => (resolve = r)));
    mountPrereviewSection(host, ctx, send);
    unmountPrereviewSection(host);
    expect(host.childElementCount).toBe(0);
    resolve(okReply);
    await flush();
    expect(host.childElementCount).toBe(0);
  });

  test("a late answer for a replaced key is dropped", async () => {
    const host = document.createElement("div");
    const resolvers: ((v: unknown) => void)[] = [];
    const send = vi.fn(() => new Promise<unknown>((r) => resolvers.push(r)));
    mountPrereviewSection(host, ctx, send);
    mountPrereviewSection(host, { ...ctx, ref: "acme/web#8" }, send);
    resolvers[0]?.({ kind: "prereview", ok: false, reason: "server_error" });
    await flush();
    expect(host.textContent).toMatch(/Asking Nimbus/);
    resolvers[1]?.(okReply);
    await flush();
    expect(host.querySelector(".nimbus-prereview")).not.toBeNull();
  });

  test("after unmount the same ctx mounts afresh and asks again", async () => {
    const host = document.createElement("div");
    const send = stubSend(okReply);
    mountPrereviewSection(host, ctx, send);
    await flush();
    unmountPrereviewSection(host);
    mountPrereviewSection(host, ctx, send);
    expect(send).toHaveBeenCalledTimes(2);
  });
});
