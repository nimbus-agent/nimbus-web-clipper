// @vitest-environment jsdom
// Offering to fetch a page: the button, the preview and each outcome.

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderFetchPreview, renderHeader, renderShell } from "../../../src/panel/panel-view.ts";
import type { FetchTarget } from "../../../src/shared/types.ts";
import {
  recordClickListeners,
  stopRecordingClickListeners,
  trustedClick,
} from "../helpers/trusted-click.ts";

// Save a copy, Update this copy and every confirm's Send act only on a trusted
// click (`requireTrusted`); jsdom's `.click()` is untrusted, so those controls
// are clicked through `trustedClick`.
beforeEach(() => {
  recordClickListeners();
});

afterEach(() => {
  stopRecordingClickListeners();
});

describe("renderHeader — fetch affordance", () => {
  it("offers the button only when the miss is fetchable, naming the product", () => {
    const yes = renderHeader(document, {
      kind: "not-indexed",
      surface: "GitHub PR · a/b #1",
      product: "github",
      fetchable: true,
    });
    const btn = yes.querySelector("button");
    expect(btn?.textContent).toBe("Fetch this from GitHub");

    const no = renderHeader(document, {
      kind: "not-indexed",
      surface: "GitHub PR · a/b #1",
      product: "github",
      fetchable: false,
    });
    // No fetch button — nothing left to fetch — but this is exactly the miss
    // `offersCapture` covers, so the capture offer takes its place.
    expect(no.querySelector(".nimbus-related__fetch")).toBeNull();
    expect(no.querySelector(".nimbus-related__capture")).not.toBeNull();
    expect(no.textContent).toContain("Not indexed.");
  });

  it("reports the click", () => {
    const seen: string[] = [];
    const el = renderHeader(
      document,
      { kind: "not-indexed", surface: "S", product: "jira", fetchable: true },
      undefined,
      (a) => seen.push(a),
    );
    (el.querySelector("button") as HTMLButtonElement).click();
    expect(seen).toEqual(["fetch"]);
  });

  it("shows progress with no button while fetching", () => {
    const el = renderHeader(document, { kind: "fetching", surface: "S", product: "github" });
    expect(el.textContent).toContain("Fetching from GitHub");
    expect(el.querySelectorAll("button")).toHaveLength(0);
  });
});

describe("renderHeader — fetch outcomes", () => {
  it("names the connector on not-configured, from the recognised product", () => {
    const el = renderHeader(document, {
      kind: "fetch-blocked",
      surface: "S",
      product: "github",
      reason: "not-configured",
      scopeGap: null,
    });
    expect(el.textContent).toContain("No GitHub connector is configured");
    // Terminal: retrying will never work, which is why this arm is not
    // collapsed — the one button here is the capture offer, not a retry.
    const buttons = el.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.className).toContain("nimbus-related__capture");
  });

  it("says plainly that it cannot fetch, with no action", () => {
    const el = renderHeader(document, {
      kind: "fetch-blocked",
      surface: "S",
      product: "github",
      reason: "unfetchable",
      scopeGap: null,
    });
    expect(el.textContent).toContain("can't fetch this page");
    // No retry — the one button here is the capture offer.
    const buttons = el.querySelectorAll("button");
    expect(buttons).toHaveLength(1);
    expect(buttons[0]?.className).toContain("nimbus-related__capture");
  });

  it("names the fetch scope — not resolve — and builds the command", () => {
    const el = renderHeader(document, {
      kind: "fetch-blocked",
      surface: "S",
      product: "github",
      reason: "needs-fetch-scope",
      scopeGap: { label: "chrome", required: "fetch", granted: ["clip", "briefs", "resolve"] },
    });
    expect(el.textContent).toContain("nimbus clip scopes chrome --set clip,briefs,resolve,fetch");
    expect(el.textContent).not.toContain("<label>");
  });

  // SECURITY end-to-end, mirroring the `needs-scope` case: full 403 detail is
  // present, but the label is unsafe to paste into a shell. Falls back to the
  // same generic guidance, leaking neither the label nor a `--set` list.
  it("falls back to generic guidance, and leaks neither label nor --set, when the label is unsafe", () => {
    const el = renderHeader(document, {
      kind: "fetch-blocked",
      surface: "S",
      product: "github",
      reason: "needs-fetch-scope",
      scopeGap: {
        label: "chrome; rm -rf ~",
        required: "fetch",
        granted: ["clip", "briefs", "resolve"],
      },
    });
    expect(el.textContent).toContain(
      "Grant it on the gateway: run nimbus clip status to find this device, then nimbus clip scopes.",
    );
    expect(el.textContent).not.toContain("chrome; rm -rf ~");
    expect(el.textContent).not.toContain("--set");
  });

  it("offers a fetch retry on a rate limit", () => {
    const seen: string[] = [];
    const el = renderHeader(
      document,
      { kind: "fetch-retry", surface: "S", reason: "rate-limited" },
      undefined,
      (a) => seen.push(a),
    );
    expect(el.textContent).toContain("Rate limited");
    (el.querySelector("button") as HTMLButtonElement).click();
    expect(seen).toEqual(["fetch"]);
  });

  it("on a timeout, never claims failure and retries the RESOLVE, not the fetch", () => {
    const seen: string[] = [];
    const el = renderHeader(
      document,
      { kind: "fetch-retry", surface: "S", reason: "still-working" },
      undefined,
      (a) => seen.push(a),
    );
    expect(el.textContent).toContain("Still working");
    expect(el.textContent?.toLowerCase()).not.toContain("failed");
    expect(el.textContent?.toLowerCase()).not.toContain("couldn't fetch");
    (el.querySelector("button") as HTMLButtonElement).click();
    // The whole point: a recovery click must not fire a second outbound request.
    expect(seen).toEqual(["resolve"]);
  });
});

describe("the fetch preview", () => {
  const target: FetchTarget = {
    product: "github",
    surface: "pr",
    url: "https://github.com/acme/web/pull/1",
  };

  it("names the target — Service/Type/Address, not a bare question", () => {
    const el = renderFetchPreview(
      document,
      target,
      () => undefined,
      () => undefined,
    );
    expect(el.textContent).toContain("Service");
    expect(el.textContent).toContain("github");
    expect(el.textContent).toContain("Type");
    expect(el.textContent).toContain("pr");
    expect(el.textContent).toContain("Address");
    expect(el.textContent).toContain(target.url);
    expect(el.textContent?.toLowerCase()).not.toContain("fetch this item?");
  });

  it("renders in the same header-state box renderHeader itself uses", () => {
    const el = renderFetchPreview(
      document,
      target,
      () => undefined,
      () => undefined,
    );
    expect(el.classList.contains("nimbus-related__header-state")).toBe(true);
  });

  it("offers Send and Cancel, each with its own stable class — never the shared action class alone", () => {
    const el = renderFetchPreview(
      document,
      target,
      () => undefined,
      () => undefined,
    );
    const send = el.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    const cancel = el.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-cancel");
    expect(send?.textContent).toBe("Send");
    expect(send?.type).toBe("button");
    expect(cancel?.textContent).toBe("Cancel");
    expect(cancel?.type).toBe("button");
  });

  it("Send and Cancel report their own click, and only their own", () => {
    const onSend = vi.fn();
    const onCancel = vi.fn();
    const el = renderFetchPreview(document, target, onSend, onCancel);
    trustedClick(el.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send"));
    expect(onSend).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it("stacks Send and Cancel full-width, not side by side, in one actions container", () => {
    const el = renderFetchPreview(
      document,
      target,
      () => undefined,
      () => undefined,
    );
    const actions = el.querySelector(".nimbus-related__fetch-actions");
    expect(actions).not.toBeNull();
    expect(actions?.children).toHaveLength(2);
    expect(actions?.children[0]?.className).toContain("nimbus-related__fetch-send");
    expect(actions?.children[1]?.className).toContain("nimbus-related__fetch-cancel");
  });

  it("renderShell shows the preview INSTEAD of the header when fetchPreview is set", () => {
    const el = renderShell(document, {
      header: {
        kind: "not-indexed",
        surface: "GitHub PR · a/b #1",
        product: "github",
        fetchable: true,
      },
      lanes: [],
      fetchPreview: { target, onSend: () => undefined, onCancel: () => undefined },
    });
    expect(el.textContent).not.toContain("Fetch this from");
    expect(el.textContent).not.toContain("Not indexed");
    expect(el.textContent).toContain("Address");
  });
});
