// @vitest-environment jsdom
// The panel body's permanent hosts for deploy, pre-review, incident and ask.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  advanceTimers,
  harness,
  headerText,
  host,
  loadPanel,
  shadow,
  usePanelHooks,
} from "./harness.ts";

usePanelHooks();

describe("the panel body's five permanent hosts (Phase 1.1, N8.1, N8.2)", () => {
  const PR482 = {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #482",
    resolveUrl: "https://github.com/acme/web/pull/482",
    scope: "acme/web",
    origin: "https://github.com",
  };
  const ISSUE = {
    ok: true,
    product: "github",
    kind: "issue",
    label: "GitHub issue",
    ref: "acme/web #9",
    resolveUrl: "https://github.com/acme/web/issues/9",
  };
  const INCIDENT = {
    ok: true,
    product: "pagerduty",
    kind: "incident",
    label: "PagerDuty incident",
    ref: "Q1ABC23",
    resolveUrl: "https://acme.pagerduty.com/incidents/Q1ABC23",
    origin: "https://acme.pagerduty.com",
  };
  const SENTRY_ISSUE = {
    ok: true,
    product: "sentry",
    kind: "issue",
    label: "Sentry issue",
    ref: "4711",
    resolveUrl: "https://acme.sentry.io/issues/4711/",
    origin: "https://acme.sentry.io",
  };
  const MONTECARLO_ALERT = {
    ok: true,
    product: "montecarlo",
    kind: "issue",
    label: "Monte Carlo alert",
    ref: "f83867b6-8f25-428b-807c-08518f63384c",
    resolveUrl: "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c",
    origin: "https://getmontecarlo.com",
  };
  const TABLE: Record<string, unknown> = {
    "/pull/482": PR482,
    "/issues/9": ISSUE,
    "/incidents/Q1ABC23": INCIDENT,
    "/issues/4711": SENTRY_ISSUE,
    "/alerts/f83867b6": MONTECARLO_ALERT,
  };

  function recognitionFor(url: string): unknown {
    const hit = Object.entries(TABLE).find(([path]) => url.includes(path));
    return hit?.[1] ?? { ok: false, reason: "unrecognised-path" };
  }

  let preflights = 0;
  let prereviews = 0;
  let incidents = 0;

  async function mountOn(path: string): Promise<ShadowRoot> {
    preflights = 0;
    prereviews = 0;
    incidents = 0;
    harness.sendMessage.mockImplementation(async (message: unknown) => {
      const m = message as { kind?: string; pageUrl?: string };
      if (m.kind === "resolve") {
        return {
          kind: "resolve",
          ok: true,
          recognition: recognitionFor(m.pageUrl ?? ""),
          outcome: { kind: "not-indexed", fetchable: false },
        };
      }
      if (m.kind === "recognise") {
        return { kind: "recognition", ok: true, recognition: recognitionFor(m.pageUrl ?? "") };
      }
      if (m.kind === "deploy-preflight") {
        preflights += 1;
        return { kind: "deploy-preflight", ok: false, reason: "unreachable" };
      }
      if (m.kind === "prereview") {
        prereviews += 1;
        return { kind: "prereview", ok: false, reason: "server_error" };
      }
      if (m.kind === "incident") {
        incidents += 1;
        return { kind: "incident", ok: false, reason: "server_error" };
      }
      return { kind: "related", ok: true, items: [] };
    });
    window.history.pushState({}, "", path);
    await loadPanel();
    await vi.waitFor(() => expect(headerText()).not.toContain("Checking Nimbus"));
    const root = shadow();
    if (root === null) throw new Error("panel shadow root not found");
    return root;
  }

  function bodyOf(root: ShadowRoot): HTMLElement {
    const body = root.querySelector<HTMLElement>(".nimbus-related__body");
    if (body === null) throw new Error("panel body not found");
    return body;
  }

  /** Moves the tab to `path` and clicks the notice's Re-read. */
  async function rereadTo(root: ShadowRoot, path: string): Promise<void> {
    window.history.pushState({}, "", path);
    await advanceTimers(600);
    const button = root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button");
    if (button === null) throw new Error("the navigation notice never appeared");
    button.click();
    await advanceTimers(0);
  }

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps the same five hosts through repaints and a re-read", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const body = bodyOf(root);
    const hosts = [...body.children];
    expect(hosts).toHaveLength(5);
    expect(hosts[0]?.classList.contains("nimbus-related__shell")).toBe(true);

    window.history.pushState({}, "", "/acme/web/issues/9");
    await advanceTimers(600); // a navAway repaint
    expect([...body.children]).toEqual(hosts);

    const button = root.querySelector<HTMLButtonElement>(".nimbus-related__navaway button");
    button?.click();
    await advanceTimers(0);
    expect([...body.children]).toEqual(hosts);
  });

  it("clears the deploy host off a deploy page and re-mounts it on the way back", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const body = bodyOf(root);
    const deployHost = body.children[1] as HTMLElement;
    await vi.waitFor(() => expect(deployHost.textContent).not.toBe(""));
    expect(preflights).toBe(1);

    await rereadTo(root, "/acme/web/issues/9");
    expect(body.children[1]).toBe(deployHost);
    expect(deployHost.childNodes).toHaveLength(0);
    expect(deployHost.className).toBe("");

    await rereadTo(root, "/acme/web/pull/482");
    await vi.waitFor(() => expect(preflights).toBe(2));
    expect(body.children[1]).toBe(deployHost);
    await vi.waitFor(() => expect(deployHost.textContent).not.toBe(""));
  });

  it("mounts the pre-review host on a PR, clears it elsewhere, and re-asks on the way back", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const body = bodyOf(root);
    const prereviewHost = body.children[2] as HTMLElement;
    await vi.waitFor(() => expect(prereviewHost.textContent).toContain("Pre-review"));
    expect(prereviews).toBe(1);

    await rereadTo(root, "/acme/web/issues/9");
    expect(body.children[2]).toBe(prereviewHost);
    expect(prereviewHost.childNodes).toHaveLength(0);
    expect(prereviews).toBe(1);

    await rereadTo(root, "/acme/web/pull/482");
    await vi.waitFor(() => expect(prereviews).toBe(2));
    expect(body.children[2]).toBe(prereviewHost);
  });

  it("mounts the incident host on a PagerDuty incident and leaves it empty on a PR", async () => {
    const root = await mountOn("/incidents/Q1ABC23");
    const body = bodyOf(root);
    const incidentHost = body.children[3] as HTMLElement;
    await vi.waitFor(() => expect(incidentHost.textContent).toContain("Incident record"));
    expect(incidents).toBe(1);
    expect(prereviews).toBe(0);
    expect((body.children[2] as HTMLElement).childNodes).toHaveLength(0);

    await rereadTo(root, "/acme/web/pull/482");
    expect(body.children[3]).toBe(incidentHost);
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(1);

    await rereadTo(root, "/incidents/Q1ABC23");
    await vi.waitFor(() => expect(incidents).toBe(2));
    expect(body.children[3]).toBe(incidentHost);
  });

  it("mounts the incident host on a Sentry issue, and a GitHub issue never asks (N8.7)", async () => {
    // Both are `issue` recognitions: only the registry's `incidentRecordKind`
    // tells them apart, so a gate on `kind` alone would fail one side.
    const root = await mountOn("/issues/4711");
    const body = bodyOf(root);
    const incidentHost = body.children[3] as HTMLElement;
    await vi.waitFor(() => expect(incidentHost.textContent).toContain("Incident record"));
    expect(incidents).toBe(1);

    await rereadTo(root, "/acme/web/issues/9");
    expect(body.children[3]).toBe(incidentHost);
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(1);
  });

  it("mounts the incident host on a Monte Carlo alert, and empties it off one (N8.8)", async () => {
    const root = await mountOn("/alerts/f83867b6-8f25-428b-807c-08518f63384c");
    const body = bodyOf(root);
    const incidentHost = body.children[3] as HTMLElement;
    await vi.waitFor(() => expect(incidentHost.textContent).toContain("Incident record"));
    expect(incidents).toBe(1);

    await rereadTo(root, "/settings/notifications");
    expect(body.children[3]).toBe(incidentHost);
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(1);
  });

  it("a PR page never asks for an incident record", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const incidentHost = bodyOf(root).children[3] as HTMLElement;
    await vi.waitFor(() => expect(prereviews).toBe(1));
    expect(incidentHost.childNodes).toHaveLength(0);
    expect(incidents).toBe(0);
  });

  it("a control in the ask host keeps its focus and value through a repaint", async () => {
    const root = await mountOn("/acme/web/pull/482");
    const askHost = bodyOf(root).children[4] as HTMLElement;
    const input = document.createElement("input");
    askHost.append(input);
    input.value = "half a question";
    input.focus();
    expect(root.activeElement).toBe(input);

    window.history.pushState({}, "", "/acme/web/issues/9");
    await advanceTimers(600); // a navAway repaint
    expect(root.querySelector(".nimbus-related__navaway")).not.toBeNull();
    expect(input.isConnected).toBe(true);
    expect(root.activeElement).toBe(input);
    expect(input.value).toBe("half a question");
  });

  it("an Escape that is part of an IME composition does not close the panel", async () => {
    await mountOn("/acme/web/pull/482");
    document.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, isComposing: true }),
    );
    expect(host()).not.toBeNull();
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(host()).toBeNull();
  });
});
