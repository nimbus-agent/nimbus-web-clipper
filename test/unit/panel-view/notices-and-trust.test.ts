// @vitest-environment jsdom
// The notices around the header, and the controls that act only on a trusted click.

import { afterEach, beforeEach, describe, expect, it, test, vi } from "vitest";
import {
  type HeaderState,
  type Lane,
  renderFetchPreview,
  renderHeader,
  renderShell,
} from "../../../src/panel/panel-view.ts";
import { PDF_CONFIRM_TEXT } from "../../../src/shared/pdf.ts";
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

describe("the navigated-away notice", () => {
  const LANES = [
    {
      id: "related",
      title: "Related",
      expanded: false,
      render: (d: Document) => d.createElement("div"),
    },
  ];

  it("names the pinned item so every lane below it is attributed", () => {
    const shell = renderShell(document, {
      header: { kind: "loading" },
      lanes: LANES,
      navAway: { pinnedRef: "acme/web #482", onReread: () => undefined },
    });
    const notice = shell.querySelector(".nimbus-related__navaway");
    expect(notice?.textContent).toContain("You've moved on.");
    expect(notice?.textContent).toContain("This panel is still about acme/web #482.");
  });

  it("falls back to generic copy when the pinned page had no ref", () => {
    const shell = renderShell(document, {
      header: { kind: "unrecognised" },
      lanes: LANES,
      navAway: { pinnedRef: null, onReread: () => undefined },
    });
    expect(shell.querySelector(".nimbus-related__navaway")?.textContent).toContain(
      "This panel is still about the page you opened it on.",
    );
  });

  // A screen-reader user must learn that the panel's subject no longer matches
  // the tab; nothing else in the panel announces it.
  it("announces itself as a status region", () => {
    const shell = renderShell(document, {
      header: { kind: "loading" },
      lanes: LANES,
      navAway: { pinnedRef: "acme/web #482", onReread: () => undefined },
    });
    expect(shell.querySelector(".nimbus-related__navaway")?.getAttribute("role")).toBe("status");
  });

  it("calls onReread once per click", () => {
    const onReread = vi.fn();
    const shell = renderShell(document, {
      header: { kind: "loading" },
      lanes: LANES,
      navAway: { pinnedRef: "acme/web #482", onReread },
    });
    shell.querySelector<HTMLButtonElement>(".nimbus-related__navaway button")?.click();
    expect(onReread).toHaveBeenCalledTimes(1);
  });

  it("renders nothing when navAway is absent", () => {
    const shell = renderShell(document, { header: { kind: "loading" }, lanes: LANES });
    expect(shell.querySelector(".nimbus-related__navaway")).toBeNull();
  });

  // The notice sits between the header and the lanes so it coexists with every
  // header state instead of replacing one.
  it("sits after the header and before the lanes, and leaves the lanes enabled", () => {
    const shell = renderShell(document, {
      header: { kind: "loading" },
      lanes: LANES,
      navAway: { pinnedRef: "acme/web #482", onReread: () => undefined },
    });
    const classes = [...shell.children].map((c) => c.className);
    expect(classes[0]).toContain("nimbus-related__header-state");
    expect(classes[1]).toContain("nimbus-related__navaway");
    expect(shell.querySelectorAll("[disabled]")).toHaveLength(0);
  });
});

describe("the panel notice", () => {
  // A live region inserted already holding its text is not reliably announced, so
  // the notice is also a focus target: the panel moves focus onto it.
  it("is a focusable status line between the header and the lanes", () => {
    const shell = renderShell(document, {
      header: { kind: "loading" },
      lanes: [],
      notice: "Nimbus can't answer here.",
    });
    const notice = shell.querySelector<HTMLElement>(".nimbus-panel__notice");
    expect(notice?.textContent).toBe("Nimbus can't answer here.");
    expect(notice?.getAttribute("role")).toBe("status");
    expect(notice?.getAttribute("tabindex")).toBe("-1");
    expect(shell.children[1]).toBe(notice);
  });

  it("renders nothing when there is no notice", () => {
    const shell = renderShell(document, { header: { kind: "loading" }, lanes: [] });
    expect(shell.querySelector(".nimbus-panel__notice")).toBeNull();
  });
});

describe("the capture refusal line", () => {
  const LANES = [
    {
      id: "related",
      title: "Related",
      expanded: false,
      render: (d: Document) => d.createElement("div"),
    },
  ];

  // Finding 1: a refusal must sit BENEATH the header, never replace it — the
  // header (and its still-live capture offer) is the retry.
  it("renders beneath the header, leaving the header's own content in place", () => {
    const shell = renderShell(document, {
      header: { kind: "unrecognised" },
      lanes: LANES,
      captureRefusal: { message: "Couldn't read this page." },
    });
    const classes = [...shell.children].map((c) => c.className);
    expect(classes[0]).toContain("nimbus-related__header-state");
    expect(classes[1]).toContain("nimbus-related__capture-refusal");
    expect(shell.querySelector(".nimbus-related__capture-refusal")?.textContent).toContain(
      "Couldn't read this page.",
    );
    // The offer (rendered by renderHeader's own unrecognised arm) is still there.
    expect(shell.querySelector(".nimbus-related__capture")).not.toBeNull();
  });

  it("renders nothing when captureRefusal is absent", () => {
    const shell = renderShell(document, { header: { kind: "unrecognised" }, lanes: LANES });
    expect(shell.querySelector(".nimbus-related__capture-refusal")).toBeNull();
  });
});

describe("trusted clicks and the PDF confirm", () => {
  const LANES: Lane[] = [];
  const GAP = { label: "chrome", required: "pdf", granted: ["clip", "briefs"] };
  const PDF_URL = "https://example.com/spec.pdf";

  test.each([
    ["Save a copy", "nimbus-related__capture"],
    ["Update this copy", "nimbus-related__recapture"],
  ])("an untrusted click on %s does nothing; a trusted one acts", (_name, cls) => {
    const onCapture = vi.fn();
    const onRecapture = vi.fn();
    const header: HeaderState =
      cls === "nimbus-related__capture"
        ? { kind: "unrecognised" }
        : {
            kind: "captured",
            item: {
              id: "nimbus:clip:1",
              service: "nimbus",
              type: "web_clip",
              title: "Runbook",
              url: "https://wiki.example.com/runbook",
              modifiedAt: 1_700_000_000_000,
            },
            ageNowMs: 1_700_000_000_000,
          };
    const el = renderHeader(document, header, undefined, undefined, onCapture, onRecapture);
    const btn = el.querySelector<HTMLButtonElement>(`button.${cls}`);
    expect(btn).not.toBeNull();
    btn?.click();
    expect(onCapture).not.toHaveBeenCalled();
    expect(onRecapture).not.toHaveBeenCalled();
    trustedClick(btn);
    expect(onCapture.mock.calls.length + onRecapture.mock.calls.length).toBe(1);
  });

  it("an untrusted click on a confirm's Send does nothing; Cancel needs no gesture", () => {
    const onSend = vi.fn();
    const onCancel = vi.fn();
    const el = renderFetchPreview(
      document,
      { product: "github", surface: "pr", url: "https://github.com/a/b/pull/1" },
      onSend,
      onCancel,
    );
    el.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send")?.click();
    expect(onSend).not.toHaveBeenCalled();
    el.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-cancel")?.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("renders the PDF confirm instead of the header, naming the URL, with a trusted-only Send", () => {
    const onSend = vi.fn();
    const onCancel = vi.fn();
    const shell = renderShell(document, {
      header: { kind: "unrecognised" },
      lanes: LANES,
      pdfConfirm: { url: PDF_URL, onSend, onCancel },
    });
    const box = shell.querySelector(".nimbus-related__header-state");
    expect(box?.querySelector(".preview__pdf")).not.toBeNull();
    expect(box?.textContent).toContain(PDF_CONFIRM_TEXT);
    expect(box?.textContent).toContain(PDF_URL);
    // The header's own offer is not on screen while the confirm is.
    expect(shell.querySelector(".nimbus-related__capture")).toBeNull();
    const send = shell.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-send");
    send?.click();
    expect(onSend).not.toHaveBeenCalled();
    trustedClick(send);
    expect(onSend).toHaveBeenCalledTimes(1);
    shell.querySelector<HTMLButtonElement>("button.nimbus-related__fetch-cancel")?.click();
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("an error header carrying a valid scope gap adds the pasteable command", () => {
    const el = renderHeader(document, {
      kind: "error",
      surface: null,
      message: "Nimbus needs the pdf permission to save PDF text. Saved as a bookmark.",
      scopeGap: GAP,
    });
    const lines = [...el.querySelectorAll(".nimbus-related__status")].map((l) => l.textContent);
    expect(lines).toEqual([
      "Nimbus needs the pdf permission to save PDF text. Saved as a bookmark.",
      "Grant it on the gateway: nimbus clip scopes chrome --set clip,briefs,pdf",
    ]);
  });

  it("an error header whose scope gap cannot build a command shows the line alone", () => {
    const el = renderHeader(document, {
      kind: "error",
      surface: null,
      message: "M.",
      scopeGap: { ...GAP, label: "chrome; rm -rf ~" },
    });
    const lines = [...el.querySelectorAll(".nimbus-related__status")].map((l) => l.textContent);
    expect(lines).toEqual(["M."]);
  });

  it("a capture refusal carrying a valid scope gap adds the pasteable command", () => {
    const shell = renderShell(document, {
      header: { kind: "unrecognised" },
      lanes: LANES,
      captureRefusal: { message: "Line.", scopeGap: GAP },
    });
    const refusal = shell.querySelector(".nimbus-related__capture-refusal");
    const lines = [...(refusal?.querySelectorAll(".nimbus-related__status") ?? [])].map(
      (l) => l.textContent,
    );
    expect(lines).toEqual([
      "Line.",
      "Grant it on the gateway: nimbus clip scopes chrome --set clip,briefs,pdf",
    ]);
  });

  it("a capture refusal without a scope gap shows the line alone", () => {
    const shell = renderShell(document, {
      header: { kind: "unrecognised" },
      lanes: LANES,
      captureRefusal: { message: "Line." },
    });
    const refusal = shell.querySelector(".nimbus-related__capture-refusal");
    expect(refusal?.querySelectorAll(".nimbus-related__status")).toHaveLength(1);
  });
});
