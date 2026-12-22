// The previews of a fetch and of a brief.

import { describe, expect, it, test } from "vitest";
import { PASSAGE_SEPARATOR } from "../../../src/shared/passage.ts";
import {
  buildBriefPreview,
  buildFetchPreview,
  SYNTHESIS_NOTICE,
} from "../../../src/shared/preview.ts";
import { type FetchTarget, SURFACE_KINDS } from "../../../src/shared/types.ts";

describe("buildFetchPreview", () => {
  const target: FetchTarget = {
    product: "github",
    surface: "pr",
    url: "https://github.com/acme/web/pull/482",
  };

  test("names what the gateway is being asked to go and get", () => {
    expect(buildFetchPreview(target).fields).toEqual([
      { label: "Service", value: "github" },
      { label: "Type", value: "pr" },
      { label: "Address", value: "https://github.com/acme/web/pull/482" },
    ]);
  });

  test("every surface kind produces a readable type, never a raw blank", () => {
    for (const surface of SURFACE_KINDS) {
      const value = buildFetchPreview({ ...target, surface }).fields[1]?.value;
      expect(value).toBeTruthy();
    }
  });
});

describe("buildBriefPreview", () => {
  const input = {
    question: "What do these changes disagree about?",
    sources: [
      { url: "https://github.com/acme/web/pull/1", title: "Fix the thing" },
      { url: "https://github.com/acme/web/pull/2", title: "Also fix the thing" },
    ],
    useIndex: false,
  };

  test("names the question and the source count", () => {
    const p = buildBriefPreview(input);
    expect(p.fields).toEqual([
      { label: "Question", value: "What do these changes disagree about?" },
      { label: "Sources", value: "2 pages" },
    ]);
  });

  test("names EVERY source, so nothing leaves unnamed", () => {
    const p = buildBriefPreview(input);
    expect(p.sources).toHaveLength(2);
    expect(p.sources[0]).toEqual({
      label: "Fix the thing",
      value: "https://github.com/acme/web/pull/1",
    });
  });

  test("uses the singular for one source", () => {
    const only = input.sources[0];
    if (only === undefined) {
      throw new Error("fixture");
    }
    const p = buildBriefPreview({ question: "q", sources: [only], useIndex: false });
    expect(p.fields[1]).toEqual({ label: "Sources", value: "1 page" });
  });

  test("carries the synthesis notice and never claims the run stays local", () => {
    const p = buildBriefPreview(input);
    expect(p.synthesisNotice).toBe(SYNTHESIS_NOTICE);
    expect(p.synthesisNotice.toLowerCase()).not.toContain("stays on your machine");
    expect(p.synthesisNotice.toLowerCase()).toContain("local or a remote model");
  });
});

describe("buildBriefPreview with passage sources", () => {
  const question = "What do these disagree about?";

  test("the count names both kinds", () => {
    const preview = buildBriefPreview({
      question,
      sources: [
        { title: "Whole", url: "http://h/w" },
        { title: "Excerpts", url: "http://h/e", passages: ["one", "two"] },
      ],
      useIndex: false,
    });
    expect(preview.fields).toEqual([
      { label: "Question", value: question },
      { label: "Sources", value: "2 sources — 1 page, 1 set of passages" },
    ]);
  });

  test("all pages reads as pages alone, as it did before passages existed", () => {
    const preview = buildBriefPreview({
      question,
      sources: [
        { title: "A", url: "http://h/a" },
        { title: "B", url: "http://h/b" },
      ],
      useIndex: false,
    });
    expect(preview.fields[1]).toEqual({ label: "Sources", value: "2 pages" });
  });

  test("all passages reads as sets of passages alone", () => {
    const preview = buildBriefPreview({
      question,
      sources: [{ title: "A", url: "http://h/a", passages: ["one"] }],
      useIndex: false,
    });
    expect(preview.fields[1]).toEqual({ label: "Sources", value: "1 set of passages" });
  });

  test("a passages row says how many; a page row says the address alone", () => {
    const preview = buildBriefPreview({
      question,
      sources: [
        { title: "Whole", url: "http://h/w" },
        { title: "Excerpts", url: "http://h/e", passages: ["one", "two", "three"] },
      ],
      useIndex: false,
    });
    expect(preview.sources).toEqual([
      { label: "Whole", value: "http://h/w" },
      { label: "Excerpts", value: "http://h/e — 3 passages" },
    ]);
  });

  test("the text of each passage source is carried, in order", () => {
    const preview = buildBriefPreview({
      question,
      sources: [{ title: "E", url: "http://h/e", passages: ["first", "second"] }],
      useIndex: false,
    });
    expect(preview.bodies).toEqual([{ label: "E", value: `first${PASSAGE_SEPARATOR}second` }]);
  });

  test("a page source carries no body — its text does not exist yet", () => {
    const preview = buildBriefPreview({
      question,
      sources: [{ title: "W", url: "http://h/w" }],
      useIndex: false,
    });
    expect(preview.bodies).toEqual([]);
  });

  test("the synthesis notice is unchanged", () => {
    const preview = buildBriefPreview({
      question,
      sources: [{ title: "W", url: "http://h/w" }],
      useIndex: false,
    });
    expect(preview.synthesisNotice).toBe(SYNTHESIS_NOTICE);
  });
});

describe("buildBriefPreview with the index option", () => {
  const SOURCE = { title: "Whole", url: "http://h/w" };

  it("says nothing about the index when the index is not searched", () => {
    const p = buildBriefPreview({ question: "q", sources: [SOURCE], useIndex: false });
    expect(p.indexNotice).toBeUndefined();
  });

  it("states the bound, the un-nameability, and that the QUESTION is what is searched", () => {
    const p = buildBriefPreview({ question: "q", sources: [SOURCE], useIndex: true });
    const notice = p.indexNotice ?? "";
    // The bound is named: "a count is not consent" cuts both ways — when the
    // members cannot be listed, the number that CAN be stated must be.
    expect(notice).toContain("8");
    // The un-nameability is stated, not glossed.
    expect(notice.toLowerCase()).toContain("cannot be listed");
    // The one thing that may leave even though the clips do not.
    expect(notice.toLowerCase()).toContain("question");
  });

  it("never claims the indexed items stay local, because the client cannot know", () => {
    const p = buildBriefPreview({ question: "q", sources: [SOURCE], useIndex: true });
    expect((p.indexNotice ?? "").toLowerCase()).not.toContain("stays on your machine");
  });

  // The gateway's brief search no longer filters to `itemType: "web_clip"`
  // (Nimbus#1253), so the notice names the whole index. Its predecessor asserted
  // the opposite — that the notice said "saved clips" and NOT "has indexed" —
  // which is what kept the wider claim out of two public store listings while
  // the widening was still an unmerged branch. Same rule, other side of it now.
  it("names the corpus the shipped gateway actually searches", () => {
    const p = buildBriefPreview({ question: "q", sources: [SOURCE], useIndex: true });
    const notice = (p.indexNotice ?? "").toLowerCase();
    expect(notice).toContain("has indexed");
    expect(notice).not.toContain("saved clips");
  });
});
