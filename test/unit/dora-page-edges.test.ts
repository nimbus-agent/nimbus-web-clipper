// @vitest-environment jsdom
// test/unit/dora-page-edges.test.ts
//
// The DORA page's tolerance edges: a page missing optional elements, replies
// that are malformed rather than refused, a stale trend reply, and controls
// that must do nothing. `dora-page.test.ts` covers the main flows; this file
// re-imports `src/dora/dora.ts` the same way (it runs on import).
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { DAY_MS } from "../../src/shared/dora.ts";
import { type ChromeHarness, installChromeMock } from "./helpers/chrome-mock.ts";

const FULL = `
  <select id="service-picker"></select>
  <button id="range-4w"></button><button id="range-13w"></button><button id="range-26w"></button>
  <p id="dora-notice" hidden></p>
  <button id="dora-pair" hidden></button>
  <ul id="delivery-rows"></ul>
  <ul id="activity-rows"></ul>
  <footer id="dora-footer"></footer>
`;
// Only what the page cannot run without; every other element is optional.
const BARE = `<button id="range-4w"></button><button id="range-13w"></button><button id="range-26w"></button>`;

let harness: ChromeHarness;

type Msg = { kind: string; serviceId?: string; range?: string; metric?: string };

const binding = (serviceId: string) => ({
  product: "github",
  origin: "https://github.com",
  scope: `acme/${serviceId}`,
  serviceId,
});

function doraOk(serviceId: string, v = 1.4) {
  const m = { value: v, unit: "deploys_per_day", sample: 9, gap: null };
  return {
    kind: "dora-metrics",
    ok: true,
    result: {
      service: serviceId,
      since_ms: 1,
      computed_at: "2026-10-07T09:00:00.000Z",
      metrics: {
        deployment_frequency: m,
        lead_time_for_changes: m,
        change_failure_rate: m,
        mttr: m,
      },
    },
  };
}

function statsOk(serviceId: string, metric: string, v = 2) {
  const point = (i: number) => ({
    start_ms: i * 7 * DAY_MS,
    end_ms: (i + 1) * 7 * DAY_MS,
    value: v,
    unit: "merges",
    sample: v,
    gap: null,
  });
  return {
    kind: "metrics-stats",
    ok: true,
    series: {
      metric,
      service: serviceId,
      window: { since_ms: 0, until_ms: 91 * DAY_MS },
      bucket_ms: 7 * DAY_MS,
      points: [point(0), point(1)],
    },
  };
}

function replies(
  bindings: unknown,
  over: Partial<Record<string, (m: Msg) => Promise<unknown>>> = {},
): (m: Msg) => Promise<unknown> {
  return async (m) => {
    const h = over[m.kind];
    if (h !== undefined) return h(m);
    if (m.kind === "service-bindings-list") return bindings;
    if (m.kind === "dora-metrics") return doraOk(m.serviceId ?? "");
    if (m.kind === "metrics-stats") return statsOk(m.serviceId ?? "", m.metric ?? "");
    return undefined;
  };
}

const listOf = (...ids: string[]) => ({
  kind: "service-bindings-list",
  ok: true,
  bindings: ids.map(binding),
});

function sent(kind?: string): Msg[] {
  const all = harness.sendMessage.mock.calls.map((c) => c[0] as Msg);
  return kind === undefined ? all : all.filter((m) => m.kind === kind);
}

async function loadPage(markup: string, search = ""): Promise<void> {
  document.body.innerHTML = markup;
  window.history.replaceState(null, "", `/dora.html${search}`);
  vi.resetModules();
  await import("../../src/dora/dora.ts");
}

const rowValue = (metric: string) =>
  document.querySelector(`[data-metric="${metric}"] .dora-row__value`)?.textContent;

const rowText = (metric: string) =>
  document.querySelector(`[data-metric="${metric}"]`)?.textContent;

beforeEach(() => {
  harness = installChromeMock();
  localStorage.clear();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a page without its optional elements", () => {
  test("still reads and renders nothing it has no place for, without throwing", async () => {
    harness.sendMessage.mockImplementation(replies(listOf("web")));
    await loadPage(BARE, "?service=web");
    await vi.waitFor(() => expect(sent("metrics-stats")).toHaveLength(6));
    expect(sent("dora-metrics")).toEqual([
      { kind: "dora-metrics", serviceId: "web", range: "13w" },
    ]);
    // Nothing was invented to hold the rows or the footer.
    expect(document.querySelectorAll(".dora-row")).toHaveLength(0);
  });

  test("an unpaired answer with no notice or pair button on the page is survived", async () => {
    harness.sendMessage.mockImplementation(
      replies(listOf(), {
        "dora-metrics": async () => ({ kind: "dora-metrics", ok: false, reason: "not_paired" }),
        "metrics-stats": async () => ({ kind: "metrics-stats", ok: false, reason: "not_paired" }),
      }),
    );
    await loadPage(BARE, "?service=web");
    await vi.waitFor(() => expect(sent("metrics-stats")).toHaveLength(6));
    await new Promise((r) => setTimeout(r, 0));
    expect(document.getElementById("dora-notice")).toBeNull();
  });

  test("an unreachable answer with no list elements on the page is survived", async () => {
    harness.sendMessage.mockImplementation(
      replies(listOf(), {
        "dora-metrics": async () => ({ kind: "dora-metrics", ok: false, reason: "unreachable" }),
        "metrics-stats": async () => ({ kind: "metrics-stats", ok: false, reason: "unreachable" }),
      }),
    );
    await loadPage(BARE, "?service=web");
    await vi.waitFor(() => expect(sent("metrics-stats")).toHaveLength(6));
    await new Promise((r) => setTimeout(r, 0));
    expect(document.querySelectorAll(".dora-row")).toHaveLength(0);
  });

  test("the range buttons still work with no picker and no service", async () => {
    harness.sendMessage.mockImplementation(replies(listOf()));
    await loadPage(BARE);
    await vi.waitFor(() => expect(sent("service-bindings-list")).toHaveLength(1));
    document.getElementById("range-26w")?.click();
    expect(document.getElementById("range-26w")?.getAttribute("aria-pressed")).toBe("true");
  });
});

describe("replies that are malformed or absent", () => {
  test("every read rejecting is the page-level unreachable notice", async () => {
    harness.sendMessage.mockImplementation(
      replies(listOf("web"), {
        "dora-metrics": async () => {
          throw new Error("Could not establish connection");
        },
        "metrics-stats": async () => {
          throw new Error("Could not establish connection");
        },
      }),
    );
    await loadPage(FULL, "?service=web");
    await vi.waitFor(() =>
      expect(document.getElementById("dora-notice")?.textContent).toBe(
        "Can't reach your Nimbus gateway.",
      ),
    );
    expect(document.querySelectorAll(".dora-row")).toHaveLength(0);
  });

  test("malformed replies fail their rows but never claim the gateway is down", async () => {
    harness.sendMessage.mockImplementation(
      replies(listOf("web"), {
        "dora-metrics": async () => ({ nonsense: true }),
        "metrics-stats": async () => ({ nonsense: true }),
      }),
    );
    await loadPage(FULL, "?service=web");
    await vi.waitFor(() =>
      expect(rowText("lead_time_for_changes")).toContain("Couldn't load this trend."),
    );
    expect(document.getElementById("dora-notice")?.hidden).toBe(true);
    expect(document.getElementById("dora-pair")?.hidden).toBe(true);
  });

  test("a bindings list the worker refuses leaves the picker empty and says none are bound", async () => {
    harness.sendMessage.mockImplementation(
      replies({ kind: "service-bindings-list", ok: false, reason: "not_paired" }),
    );
    await loadPage(FULL);
    await vi.waitFor(() => expect(document.getElementById("dora-notice")?.hidden).toBe(false));
    expect(document.getElementById("dora-notice")?.textContent).toContain("No services bound yet");
    expect(sent("dora-metrics")).toHaveLength(0);
  });

  test("with no service bound and a gateway that does not answer, the page says so instead of asking to bind one", async () => {
    harness.sendMessage.mockImplementation(
      replies(listOf(), {
        "connection-status": async () => ({
          kind: "connection",
          paired: true,
          label: "MacBook",
          origin: "http://127.0.0.1:7474",
          pairedAt: 0,
          queueDepth: 0,
          reachable: false,
          stale: false,
        }),
      }),
    );
    await loadPage(FULL);
    await vi.waitFor(() => expect(document.getElementById("dora-notice")?.hidden).toBe(false));
    expect(document.getElementById("dora-notice")?.textContent).toBe(
      "Can't reach your Nimbus gateway.",
    );
    expect(document.getElementById("dora-pair")?.hidden).toBe(true);
  });

  test("with no service bound and no pairing, the page says so and offers to pair", async () => {
    harness.sendMessage.mockImplementation(
      replies(listOf(), {
        "connection-status": async () => ({ kind: "connection", paired: false }),
      }),
    );
    await loadPage(FULL);
    await vi.waitFor(() => expect(document.getElementById("dora-notice")?.hidden).toBe(false));
    expect(document.getElementById("dora-notice")?.textContent).toBe(
      "This browser isn't paired with a Nimbus gateway yet.",
    );
    expect(document.getElementById("dora-pair")?.hidden).toBe(false);
  });
});

describe("a stale trend reply", () => {
  test("never overwrites the rows of the range chosen after it was asked", async () => {
    let releaseOld: (v: unknown) => void = () => undefined;
    const oldReply = new Promise((r) => {
      releaseOld = r;
    });
    harness.sendMessage.mockImplementation(
      replies(listOf("web"), {
        "metrics-stats": async (m) =>
          m.metric === "pr-merges" && m.range === "13w"
            ? oldReply
            : statsOk("web", m.metric ?? "", m.range === "26w" ? 7 : 1),
      }),
    );
    await loadPage(FULL, "?service=web");
    await vi.waitFor(() => expect(sent("metrics-stats")).toHaveLength(6));
    document.getElementById("range-26w")?.click();
    await vi.waitFor(() => expect(rowValue("pr-merges")).toBe("14"));
    releaseOld(statsOk("web", "pr-merges", 1));
    await new Promise((r) => setTimeout(r, 0));
    expect(rowValue("pr-merges")).toBe("14");
  });
});

describe("controls that must do nothing", () => {
  test("clicking the range already shown reads nothing more", async () => {
    harness.sendMessage.mockImplementation(replies(listOf("web")));
    await loadPage(FULL, "?service=web");
    await vi.waitFor(() => expect(sent("metrics-stats")).toHaveLength(6));
    document.getElementById("range-13w")?.click();
    await new Promise((r) => setTimeout(r, 0));
    expect(sent("dora-metrics")).toHaveLength(1);
    expect(sent("metrics-stats")).toHaveLength(6);
  });

  test("choosing the placeholder before any service is chosen reads nothing", async () => {
    harness.sendMessage.mockImplementation(replies(listOf("web", "api")));
    await loadPage(FULL);
    await vi.waitFor(() => expect(sent("service-bindings-list")).toHaveLength(1));
    const picker = document.getElementById("service-picker") as HTMLSelectElement;
    picker.value = "";
    picker.dispatchEvent(new Event("change"));
    await new Promise((r) => setTimeout(r, 0));
    expect(picker.value).toBe("");
    expect(sent("dora-metrics")).toHaveLength(0);
  });
});
