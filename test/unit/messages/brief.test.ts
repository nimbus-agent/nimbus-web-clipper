// Guards for the research-brief and passage messages.

import { describe, expect, it, test } from "vitest";
import { BRIEF_CAPS } from "../../../src/shared/brief.ts";
import {
  isBriefPanelLatestRequest,
  isBriefPanelStartRequest,
  isBriefStartRequest,
  isPassageClearRequest,
  isPassageDropRequest,
} from "../../../src/shared/messages.ts";

describe("isBriefStartRequest", () => {
  it("accepts a well-formed request", () => {
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q",
        picks: [
          { kind: "tab", id: 1 },
          { kind: "tab", id: 2 },
        ],
        useIndex: false,
      }),
    ).toBe(true);
  });

  it("rejects a non-array picks", () => {
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", picks: 1 })).toBe(false);
  });

  it("rejects an empty picks — a brief needs at least one source", () => {
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", picks: [] })).toBe(false);
  });

  it("rejects a blank question", () => {
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "   ",
        picks: [{ kind: "tab", id: 1 }],
      }),
    ).toBe(false);
  });

  it("rejects the wrong kind", () => {
    expect(
      isBriefStartRequest({ kind: "clip", question: "q", picks: [{ kind: "tab", id: 1 }] }),
    ).toBe(false);
  });

  it("rejects non-objects", () => {
    expect(isBriefStartRequest(null)).toBe(false);
    expect(isBriefStartRequest("brief-start")).toBe(false);
  });

  it("accepts a brief-start carrying useIndex", () => {
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q",
        picks: [{ kind: "tab", id: 1 }],
        useIndex: true,
      }),
    ).toBe(true);
  });

  it("rejects a brief-start whose useIndex is missing or not a boolean", () => {
    const base = { kind: "brief-start", question: "q", picks: [{ kind: "tab", id: 1 }] };
    expect(isBriefStartRequest(base)).toBe(false);
    expect(isBriefStartRequest({ ...base, useIndex: "true" })).toBe(false);
    expect(isBriefStartRequest({ ...base, useIndex: 1 })).toBe(false);
  });

  it("the guard's caps match shared/brief.ts, which is the source of truth", () => {
    // Two literals for one rule drift silently; this is the assertion that stops
    // it. The guard cannot import BRIEF_CAPS without dragging types.ts into the
    // narrowing boundary, so the agreement is checked here instead.
    const tooMany = Array.from({ length: BRIEF_CAPS.maxSources + 1 }, () => ({
      kind: "tab" as const,
      id: 1,
    }));
    const atCap = Array.from({ length: BRIEF_CAPS.maxSources }, () => ({
      kind: "tab" as const,
      id: 1,
    }));
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", picks: tooMany })).toBe(false);
    expect(
      isBriefStartRequest({ kind: "brief-start", question: "q", picks: atCap, useIndex: false }),
    ).toBe(true);
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q".repeat(BRIEF_CAPS.maxQuestionChars),
        picks: [{ kind: "tab", id: 1 }],
        useIndex: false,
      }),
    ).toBe(true);
    expect(
      isBriefStartRequest({
        kind: "brief-start",
        question: "q".repeat(BRIEF_CAPS.maxQuestionChars + 1),
        picks: [{ kind: "tab", id: 1 }],
      }),
    ).toBe(false);
  });
});

describe("isBriefStartRequest picks", () => {
  const base = { kind: "brief-start", question: "q", useIndex: false };

  test("accepts a mixed, ordered pick list", () => {
    expect(
      isBriefStartRequest({
        ...base,
        picks: [
          { kind: "tab", id: 3 },
          { kind: "passages", url: "http://h/a" },
        ],
      }),
    ).toBe(true);
  });

  test("rejects an empty or over-long list", () => {
    expect(isBriefStartRequest({ ...base, picks: [] })).toBe(false);
    expect(
      isBriefStartRequest({
        ...base,
        picks: Array.from({ length: 21 }, () => ({ kind: "tab", id: 1 })),
      }),
    ).toBe(false);
  });

  test("rejects a kind outside the union", () => {
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "clip", id: 1 }] })).toBe(false);
  });

  test("rejects a non-integer or negative tab id, as tabIds did", () => {
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: 1.5 }] })).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: -1 }] })).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "tab", id: "1" }] })).toBe(false);
  });

  test("rejects a url safeHttpUrl rejects, not merely a non-string", () => {
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "passages", url: 5 }] })).toBe(false);
    expect(
      isBriefStartRequest({ ...base, picks: [{ kind: "passages", url: "javascript:alert(1)" }] }),
    ).toBe(false);
    expect(isBriefStartRequest({ ...base, picks: [{ kind: "passages", url: "not a url" }] })).toBe(
      false,
    );
  });

  test("still rejects a missing or over-long question", () => {
    expect(isBriefStartRequest({ kind: "brief-start", picks: [{ kind: "tab", id: 1 }] })).toBe(
      false,
    );
    expect(
      isBriefStartRequest({
        ...base,
        question: "q".repeat(BRIEF_CAPS.maxQuestionChars + 1),
        picks: [{ kind: "tab", id: 1 }],
      }),
    ).toBe(false);
  });

  // Before `picks`, a request named its tabs as `{tabIds: number[]}`. `picks` is
  // absent from that shape, so it reads as `undefined` and fails the
  // `Array.isArray` check — the old shape is rejected, not silently accepted.
  test("rejects the old {tabIds} shape", () => {
    expect(isBriefStartRequest({ kind: "brief-start", question: "q", tabIds: [1, 2] })).toBe(false);
  });
});

describe("isPassageDropRequest", () => {
  test("accepts a whole-page drop, which carries no `at`", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a" })).toBe(true);
  });

  test("accepts one passage, named by its capture instant", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: 100 })).toBe(true);
  });

  test("rejects a url safeHttpUrl rejects, not merely a non-string", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: 5 })).toBe(false);
    expect(isPassageDropRequest({ kind: "passage-drop", url: "javascript:alert(1)" })).toBe(false);
    expect(isPassageDropRequest({ kind: "passage-drop", url: "not a url" })).toBe(false);
  });

  test("rejects a non-integer `at` rather than letting it match nothing", () => {
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: 1.5 })).toBe(false);
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: "100" })).toBe(
      false,
    );
    expect(isPassageDropRequest({ kind: "passage-drop", url: "http://h/a", at: null })).toBe(false);
  });

  test("rejects the wrong kind and non-objects", () => {
    expect(isPassageDropRequest({ kind: "passage-clear", url: "http://h/a" })).toBe(false);
    expect(isPassageDropRequest(null)).toBe(false);
    expect(isPassageDropRequest("passage-drop")).toBe(false);
  });
});

describe("isPassageClearRequest", () => {
  test("accepts the bare message and rejects everything else", () => {
    expect(isPassageClearRequest({ kind: "passage-clear" })).toBe(true);
    expect(isPassageClearRequest({ kind: "passage-drop", url: "http://h/a" })).toBe(false);
    expect(isPassageClearRequest(null)).toBe(false);
  });
});

describe("isBriefStartRequest — a tab pick's url", () => {
  const start = (pick: unknown) =>
    isBriefStartRequest({ kind: "brief-start", question: "q", picks: [pick], useIndex: false });

  it("accepts a tab pick with and without a url", () => {
    expect(start({ kind: "tab", id: 1 })).toBe(true);
    expect(start({ kind: "tab", id: 1, url: "https://a.test/x" })).toBe(true);
  });

  it("rejects a tab pick whose url is unsafe or not a string", () => {
    expect(start({ kind: "tab", id: 1, url: "data:x" })).toBe(false);
    expect(start({ kind: "tab", id: 1, url: 7 })).toBe(false);
  });
});

describe("isBriefPanelStartRequest", () => {
  const ok = {
    kind: "brief-panel-start",
    question: "q",
    useIndex: false,
    pageUrl: "https://a.test/x",
  };

  it("accepts a well-formed request", () => {
    expect(isBriefPanelStartRequest(ok)).toBe(true);
  });

  it("rejects a blank or over-long question", () => {
    expect(isBriefPanelStartRequest({ ...ok, question: "  " })).toBe(false);
    expect(
      isBriefPanelStartRequest({ ...ok, question: "x".repeat(BRIEF_CAPS.maxQuestionChars + 1) }),
    ).toBe(false);
  });

  it("requires useIndex as a real boolean", () => {
    const { useIndex: _drop, ...noIndex } = ok;
    expect(isBriefPanelStartRequest(noIndex)).toBe(false);
    expect(isBriefPanelStartRequest({ ...ok, useIndex: "false" })).toBe(false);
  });

  it("requires a safe http pageUrl", () => {
    const { pageUrl: _drop, ...noUrl } = ok;
    expect(isBriefPanelStartRequest(noUrl)).toBe(false);
    expect(isBriefPanelStartRequest({ ...ok, pageUrl: "javascript:alert(1)" })).toBe(false);
  });
});

describe("isBriefPanelLatestRequest", () => {
  it("accepts a safe pageUrl and rejects a bad one", () => {
    expect(
      isBriefPanelLatestRequest({ kind: "brief-panel-latest", pageUrl: "https://a.test/x" }),
    ).toBe(true);
    expect(isBriefPanelLatestRequest({ kind: "brief-panel-latest", pageUrl: "data:x" })).toBe(
      false,
    );
    expect(isBriefPanelLatestRequest({ kind: "brief-panel-latest" })).toBe(false);
  });
});
