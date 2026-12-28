/** @vitest-environment jsdom */
// test/unit/prereview-view.test.ts
import { describe, expect, test, vi } from "vitest";
import { PREREVIEW_BRIEF } from "../../scripts/screenshots/gateway-fixtures.ts";
import {
  PREREVIEW_NOTE_MAX,
  renderPrereviewBrief,
  renderPrereviewFailure,
  renderPrereviewFrame,
  renderPrereviewLoading,
} from "../../src/panel/prereview/prereview-view.ts";
import type { PrereviewResponse } from "../../src/shared/messages.ts";
import type { PrereviewBrief } from "../../src/shared/prereview.ts";

type Failure = Extract<PrereviewResponse, { ok: false }>;
/** Omit over each arm of the union, so arm-specific keys survive. */
type FailureBody = Failure extends infer F
  ? F extends Failure
    ? Omit<F, "kind" | "ok">
    : never
  : never;

/** A mutable deep copy of the fixture, with overrides applied by the caller. */
function brief(mutate: (b: Mutable<PrereviewBrief>) => void = () => {}): PrereviewBrief {
  const b = structuredClone(PREREVIEW_BRIEF) as unknown as Mutable<PrereviewBrief>;
  mutate(b);
  return b as PrereviewBrief;
}

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

const text = (el: HTMLElement | null): string => el?.textContent ?? "";

describe("renderPrereviewFrame / renderPrereviewLoading", () => {
  test("the frame carries a 'Pre-review' heading outside the body it returns", () => {
    const { section, body } = renderPrereviewFrame(document);
    expect(section.contains(body)).toBe(true);
    expect(text(section)).toContain("Pre-review");
    expect(text(body)).toBe("");
  });

  test("loading says it is asking", () => {
    expect(text(renderPrereviewLoading(document))).toMatch(/pre-review/i);
  });
});

describe("renderPrereviewBrief — size", () => {
  test("renders the size line in lines", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.size = { total: 412, cohortMedian: 120, percentile: 80, comparable: 30 };
      }),
    );
    expect(text(el)).toContain(
      "Changes 412 lines — larger than 80% of 30 comparable merged PRs (median 120 lines)",
    );
  });

  test("size: null renders no size block", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.size = null;
      }),
    );
    expect(el.querySelector(".nimbus-prereview__size")).toBeNull();
    expect(text(el)).not.toContain("comparable merged PRs");
  });
});

describe("renderPrereviewBrief — co-changes", () => {
  test("files not covered wins over everything", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.target.filesCovered = false;
        b.target.filesTruncated = true;
      }),
    );
    expect(text(el)).toContain("not in your index");
    expect(text(el)).not.toContain("the repository root");
  });

  test("a truncated file list is 'incomplete', not 'none'", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.target.filesTruncated = true;
        b.coChanges = [];
      }),
    );
    expect(text(el)).toContain("incomplete");
    expect(text(el)).not.toContain("No co-change pattern met the threshold");
  });

  test("empty with thin history says so", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.coChanges = [];
        b.counts.areasThinHistory = 2;
        b.counts.areasTotal = 5;
      }),
    );
    expect(text(el)).toContain(
      "No co-change pattern met the threshold; 2 of 5 areas had too little history to judge.",
    );
  });

  test("a truncated file list wins over thin history", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.target.filesCovered = true;
        b.target.filesTruncated = true;
        b.counts.areasThinHistory = 2;
        b.coChanges = [];
      }),
    );
    expect(text(el)).toContain("incomplete");
    expect(text(el)).not.toContain("too little history");
  });

  test("empty otherwise: no pattern met the threshold", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.coChanges = [];
      }),
    );
    expect(text(el)).toContain("No co-change pattern met the threshold");
  });

  test("a root area reads 'the repository root'; a directory companion gets a trailing /", () => {
    const el = renderPrereviewBrief(document, brief());
    const row = el.querySelector(".nimbus-prereview__cochange");
    expect(text(row as HTMLElement)).toContain(
      "In 4 of 6 merged PRs that changed the repository root, docs/ also changed. This pull request does not change it. Examples: ",
    );
  });

  test("a non-root area gets a trailing /, a file companion does not", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        const row = b.coChanges[0];
        if (row === undefined) throw new Error("fixture");
        row.area = "src/cache";
        row.companion = "src/cache.test.ts";
        row.companionKind = "file";
      }),
    );
    expect(text(el)).toContain(
      "changed src/cache/, src/cache.test.ts also changed. This pull request does not change it.",
    );
  });

  test("a co-change with no example pull requests offers none", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        const row = b.coChanges[0];
        if (row === undefined) throw new Error("fixture");
        row.examples = [];
      }),
    );
    const row = el.querySelector(".nimbus-prereview__cochange") as HTMLElement;
    expect(text(row).endsWith("This pull request does not change it.")).toBe(true);
  });

  test("an example PR with an https url is a link", () => {
    const el = renderPrereviewBrief(document, brief());
    const a = el.querySelector(".nimbus-prereview__cochange a");
    expect(a?.getAttribute("href")).toBe("https://github.com/acme/widgets/pull/9");
    expect(a?.textContent).toBe("Rework docs");
  });

  test("an example PR with url: null is plain text", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        const ex = b.coChanges[0]?.examples[0];
        if (ex === undefined) throw new Error("fixture");
        ex.url = null;
      }),
    );
    const row = el.querySelector(".nimbus-prereview__cochange") as HTMLElement;
    expect(row.querySelector("a")).toBeNull();
    expect(text(row)).toContain("Rework docs");
  });
});

describe("renderPrereviewBrief — review notes", () => {
  test("null: this service indexes no reviews", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.reviewNotes = null;
      }),
    );
    expect(text(el)).toContain("No review data is indexed for this service");
  });

  test("empty: nothing of yours matched", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.reviewNotes = [];
      }),
    );
    expect(text(el)).toContain("No past review of yours matched");
  });

  test("a note shows its PR, state and UTC date", () => {
    const el = renderPrereviewBrief(document, brief());
    const notes = el.querySelectorAll(".nimbus-prereview__note");
    expect(notes).toHaveLength(2);
    const first = notes[0] as HTMLElement;
    expect(first.querySelector("a")?.getAttribute("href")).toBe(
      "https://github.com/acme/widgets/pull/7",
    );
    expect(text(first)).toContain("changes requested");
    expect(text(first)).toContain(new Date(1_739_000_000_000).toISOString().slice(0, 10));
    expect(text(first)).toContain("Please rename this helper.");
    expect(text(notes[1] as HTMLElement)).toContain("commented");
    expect((notes[1] as HTMLElement).querySelector("a")).toBeNull();
  });

  test("a date that cannot be formatted does not throw; the note renders without it", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        const n = b.reviewNotes?.[0];
        if (n === undefined) throw new Error("fixture");
        n.reviewedAtMs = 1e20;
      }),
    );
    const head = text(el.querySelector(".nimbus-prereview__note-head") as HTMLElement);
    expect(head).toContain("changes requested");
    expect(head).not.toContain(" on ");
    expect(text(el)).toContain("Please rename this helper.");
  });

  test("a long body is collapsed and capped with an ellipsis", () => {
    const long = `${"word  \n ".repeat(20)}${"x".repeat(400)}`;
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        const n = b.reviewNotes?.[0];
        if (n === undefined) throw new Error("fixture");
        n.body = long;
      }),
    );
    const body = text(el.querySelector(".nimbus-prereview__note-body") as HTMLElement);
    expect(body.length).toBeLessThanOrEqual(PREREVIEW_NOTE_MAX + 1);
    expect(body.endsWith("…")).toBe(true);
    expect(body).not.toMatch(/\s{2}|\n/);
  });

  test("markup in a body stays text", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        const n = b.reviewNotes?.[0];
        if (n === undefined) throw new Error("fixture");
        n.body = "<img src=x onerror=1>";
      }),
    );
    expect(el.querySelector("img")).toBeNull();
    expect(text(el)).toContain("<img src=x onerror=1>");
  });

  test("more matched than shown: 'N more not shown'", () => {
    const el = renderPrereviewBrief(document, brief());
    expect(text(el)).toContain("3 more not shown");
  });

  test("no 'more' line when all are shown", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.counts.reviewsMatched = 2;
      }),
    );
    expect(text(el)).not.toContain("more not shown");
  });

  test("review terms follow the notes", () => {
    const el = renderPrereviewBrief(document, brief());
    const terms = el.querySelector(".nimbus-prereview__terms") as HTMLElement;
    expect(text(terms)).toBe("Words that recur in your reviews: naming (3), tests (2)");
    const notes = el.querySelectorAll(".nimbus-prereview__note");
    const last = notes[notes.length - 1] as HTMLElement;
    expect(last.compareDocumentPosition(terms) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("empty reviewTerms: no terms line", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.reviewTerms = [];
      }),
    );
    expect(el.querySelector(".nimbus-prereview__terms")).toBeNull();
    expect(text(el)).not.toContain("Words that recur");
  });
});

describe("renderPrereviewBrief — gaps and order", () => {
  test("gaps are rendered through renderGaps", () => {
    const el = renderPrereviewBrief(document, brief());
    const gaps = el.querySelector(".nimbus-findings__gaps") as HTMLElement;
    expect(text(gaps)).toContain("No review history is indexed for this repository.");
    expect(text(gaps)).toContain("Connect GitHub reviews.");
  });

  test("no gaps: no gaps box", () => {
    const el = renderPrereviewBrief(
      document,
      brief((b) => {
        b.gaps = [];
      }),
    );
    expect(el.querySelector(".nimbus-findings__gaps")).toBeNull();
  });

  test("size, then co-changes, then reviews, then gaps", () => {
    const t = text(renderPrereviewBrief(document, brief()));
    const size = t.indexOf("Changes 120 lines");
    const co = t.indexOf("the repository root");
    const rev = t.indexOf("Please rename");
    const gap = t.indexOf("No review history is indexed");
    expect(size).toBeGreaterThanOrEqual(0);
    expect(size).toBeLessThan(co);
    expect(co).toBeLessThan(rev);
    expect(rev).toBeLessThan(gap);
  });
});

describe("renderPrereviewFailure", () => {
  const fail = (f: FailureBody): Failure => ({ kind: "prereview", ok: false, ...f }) as Failure;
  const noop = (): void => {};

  test.each(["unsupported", "not_a_pr_page"] as const)("%s renders nothing", (reason) => {
    expect(renderPrereviewFailure(document, fail({ reason }), noop)).toBeNull();
  });

  test("a dismissed scope refusal renders nothing", () => {
    const res = fail({
      reason: "insufficient_scope",
      dismissed: true,
      scopeGap: { label: "laptop", required: "prereview", granted: ["clip"] },
    });
    expect(renderPrereviewFailure(document, res, noop)).toBeNull();
  });

  test("a scope refusal with a safe gap: one line, a disclosed command, a dismiss button", () => {
    const onDismiss = vi.fn();
    const el = renderPrereviewFailure(
      document,
      fail({
        reason: "insufficient_scope",
        dismissed: false,
        scopeGap: { label: "laptop", required: "prereview", granted: ["clip", "resolve"] },
      }),
      onDismiss,
    ) as HTMLElement;
    expect(text(el)).toContain("needs a separate grant");
    const details = el.querySelector("details") as HTMLElement;
    expect(details).not.toBeNull();
    expect(text(details)).toContain("nimbus clip scopes");
    expect(text(details)).toContain("prereview");
    expect(text(details.querySelector("code") as HTMLElement)).toBe(
      "nimbus clip scopes laptop --set clip,resolve,prereview",
    );
    const button = [...el.querySelectorAll("button")].find(
      (b) => b.textContent === "Don't show this again",
    );
    button?.click();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  test.each([
    ["no scopeGap", undefined],
    ["an unsafe label", { label: "Mock Device", required: "prereview", granted: ["clip"] }],
  ])("a scope refusal with %s: generic guidance, no pasteable command", (_name, scopeGap) => {
    const onDismiss = vi.fn();
    const el = renderPrereviewFailure(
      document,
      fail({
        reason: "insufficient_scope",
        dismissed: false,
        ...(scopeGap === undefined ? {} : { scopeGap }),
      }),
      onDismiss,
    ) as HTMLElement;
    expect(text(el)).toContain("needs a separate grant");
    expect(text(el)).toContain("nimbus clip scopes");
    expect(text(el)).toContain("prereview");
    expect(el.querySelector("code")).toBeNull();
    expect(text(el)).not.toContain("--set");
    expect(text(el)).not.toContain("Mock Device");
    const button = [...el.querySelectorAll("button")].find(
      (b) => b.textContent === "Don't show this again",
    );
    button?.click();
    expect(onDismiss).toHaveBeenCalledOnce();
  });

  test.each([
    [{ reason: "unresolved", miss: "not_indexed" }, "nimbus connector sync"],
    [{ reason: "unresolved", miss: "ambiguous" }, "more than one indexed item"],
    [{ reason: "unresolved", miss: "not_a_pr" }, "isn't a pull request"],
    [{ reason: "unresolved", miss: "unresolvable_url" }, "couldn't ask about this page"],
    [{ reason: "timeout" }, "took too long"],
    [{ reason: "rate_limited" }, "busy"],
    [{ reason: "server_error" }, "couldn't build a pre-review"],
    [{ reason: "malformed" }, "couldn't read the gateway's answer"],
    [{ reason: "unpaired" }, "Pair in Options"],
    [{ reason: "unauthorized" }, "Nimbus rejected this pairing. Re-pair in Options."],
    [{ reason: "unreachable" }, "Couldn't connect to Nimbus."],
  ] as const)("%o → %s", (f, expected) => {
    const el = renderPrereviewFailure(document, fail(f as FailureBody), noop);
    expect(text(el)).toContain(expected);
  });
});
