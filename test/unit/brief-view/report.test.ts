// @vitest-environment jsdom
// Each brief state, the citations and the rendered report.

import { beforeEach, describe, expect, it } from "vitest";
import type { BriefState } from "../../../src/background/brief-handlers.ts";
import { briefFailureText, sourceReasonText } from "../../../src/brief/brief-failure.ts";
import { renderBriefReport, renderState } from "../../../src/brief/brief-view.ts";
import type { BriefCitation, BriefReport } from "../../../src/shared/brief-report.ts";

let root: HTMLElement;

beforeEach(() => {
  // replaceChildren, not innerHTML — this file asserts that the view never
  // parses text as markup, so it should not reach for the parser itself either.
  document.body.replaceChildren();
  root = document.createElement("div");
  document.body.appendChild(root);
});

const report: BriefReport = {
  summary: "They disagree about retries.",
  findings: [
    { text: "A retries.", citations: [{ kind: "source", title: "A", quote: "we retry" }] },
  ],
  conflicts: [
    {
      text: "A retries, B does not.",
      citations: [
        { kind: "source", title: "A" },
        { kind: "source", title: "B" },
      ],
    },
  ],
  gaps: ["Only 2 of 3 sources were read.", "Ran on a remote model."],
  synthesis: { model: "gpt", remote: true, disclosure: "Ran on a remote model." },
};

function done(over: Partial<Extract<BriefState, { kind: "done" }>> = {}): BriefState {
  return { kind: "done", id: "b1", report, skipped: [], truncated: [], ...over };
}

describe("renderState", () => {
  it("shows feed progress", () => {
    renderState(root, { kind: "feeding", id: "b1", received: 2, expected: 5 });
    expect(root.textContent).toContain("2");
    expect(root.textContent).toContain("5");
  });

  it("renders summary, findings and conflicts", () => {
    renderState(root, done());
    expect(root.textContent).toContain("They disagree about retries.");
    expect(root.textContent).toContain("A retries.");
    expect(root.textContent).toContain("A retries, B does not.");
  });

  it("renders the remote banner and does NOT repeat it in gaps", () => {
    renderState(root, done());
    const text = root.textContent ?? "";
    const occurrences = text.split("Ran on a remote model.").length - 1;
    expect(occurrences).toBe(1);
    expect(text).toContain("Only 2 of 3 sources were read.");
  });

  it("names the model that answered", () => {
    renderState(root, done());
    expect(root.textContent).toContain("gpt");
  });

  it("says so plainly when the answer stayed on the machine", () => {
    renderState(
      root,
      done({ report: { ...report, gaps: [], synthesis: { model: "llama3", remote: false } } }),
    );
    expect(root.textContent?.toLowerCase()).toContain("on your machine");
    expect(root.textContent).toContain("llama3");
  });

  it("names skipped sources and shortened ones", () => {
    renderState(root, done({ skipped: [{ title: "C", reason: "url-changed" }], truncated: ["A"] }));
    expect(root.textContent).toContain("C");
    expect(root.textContent).toContain("A");
  });

  it("renders a failure with its reason and never as an empty panel", () => {
    renderState(root, { kind: "failed", id: "b1", reason: "briefs_disabled", hint: "turn it on" });
    expect(root.textContent).toContain("turn it on");
    expect(root.textContent?.trim()).not.toBe("");
  });

  it("renders a failure with no hint as its plain-words reason alone", () => {
    renderState(root, { kind: "failed", id: "b1", reason: "unreachable" });
    expect(root.querySelector(".brief__error")?.textContent).toBe(
      briefFailureText("unreachable", "page"),
    );
    expect(root.querySelector(".brief__note")).toBeNull();
  });

  it("idle renders nothing — and clears whatever was there", () => {
    renderState(root, done());
    renderState(root, { kind: "idle" });
    expect(root.childElementCount).toBe(0);
  });

  it("a remote answer with no disclosure of its own still says it was remote", () => {
    renderState(
      root,
      done({ report: { ...report, gaps: [], synthesis: { model: "gpt", remote: true } } }),
    );
    expect(root.querySelector(".brief__banner--remote")?.textContent).toBe(
      "This brief was written by a remote model.",
    );
  });

  // `save-failed` with no retained report renders as its own state, in the
  // user's words per reason — and an unexpected reason is named, not hidden.
  it.each([
    [
      "not_found",
      "This brief is no longer available to save — your gateway only keeps a finished brief for a while.",
    ],
    ["not_paired", "Not paired with a gateway any more, so there is nowhere to save it."],
    ["unreachable", "Couldn't save it: unreachable."],
  ])("a save-failed for %s says why in plain words", (reason, sentence) => {
    renderState(root, { kind: "save-failed", id: "b1", reason });
    expect(root.querySelector(".brief__error")?.textContent).toBe(sentence);
  });

  it("A FAILED SAVE KEEPS THE REPORT ON SCREEN and offers the button again", () => {
    // The whole reason `saveError` exists rather than a transition to `failed`:
    // the user was reading this brief, and a refused save must not erase it.
    renderState(root, done({ saveError: "expired" }));
    expect(root.textContent).toContain("They disagree about retries.");
    expect(root.textContent?.toLowerCase()).toContain("no longer available to save");
    expect(root.querySelector("#save-brief")).not.toBeNull();
  });

  it("hides the save button once saved, and shows no save error", () => {
    renderState(root, done({ savedItemId: "i1" }));
    expect(root.querySelector("#save-brief")).toBeNull();
    expect(root.textContent).toContain("Saved to your index.");
  });

  it("says when the saved copy lost its quotes", () => {
    const stripped: BriefReport = {
      ...report,
      gaps: [...report.gaps, "Supporting quotes were omitted from the saved copy (size limit)."],
    };
    renderState(root, done({ report: stripped, savedItemId: "i1" }));
    expect(root.textContent?.toLowerCase()).toContain("left out the supporting quotes");
  });

  it("links an http(s) citation url, opened safely", () => {
    const withUrl: BriefReport = {
      ...report,
      findings: [
        { text: "f", citations: [{ kind: "source", title: "A", url: "https://ex.com/a" }] },
      ],
    };
    renderState(root, done({ report: withUrl }));
    const a = root.querySelector<HTMLAnchorElement>("a");
    expect(a?.href).toBe("https://ex.com/a");
    expect(a?.rel).toBe("noopener noreferrer");
    expect(a?.target).toBe("_blank");
  });

  it("NEVER puts a javascript: citation url into an href, but still shows it", () => {
    // The report crosses two trust boundaries and isBriefReport only checks that
    // `url` is a string. Rendering it as text keeps the hostile citation visible
    // rather than hiding what was claimed.
    for (const hostile of [
      "javascript:alert(1)",
      "data:text/html,<script>1</script>",
      "vbscript:x",
    ]) {
      document.body.replaceChildren();
      root = document.createElement("div");
      document.body.appendChild(root);
      const withUrl: BriefReport = {
        ...report,
        findings: [{ text: "f", citations: [{ kind: "source", title: "A", url: hostile }] }],
      };
      renderState(root, done({ report: withUrl }));
      expect(root.querySelector("a")).toBeNull();
      expect(root.textContent).toContain(hostile);
    }
  });

  it("escapes source-controlled text rather than parsing it as HTML", () => {
    renderState(root, done({ report: { ...report, summary: "<img src=x onerror=alert(1)>" } }));
    expect(root.querySelector("img")).toBeNull();
    expect(root.textContent).toContain("<img src=x onerror=alert(1)>");
  });
});

// Drives the exported renderState path for a single citation, then hands back
// the one <li> that citation rendered into — so each case below can assert on
// that li alone without re-deriving the surrounding finding markup.
function renderCitationsFor(citations: readonly BriefCitation[]): HTMLElement {
  document.body.replaceChildren();
  root = document.createElement("div");
  document.body.appendChild(root);
  const withCitations: BriefReport = {
    ...report,
    findings: [{ text: "f", citations }],
  };
  renderState(root, done({ report: withCitations }));
  const li = root.querySelector("ul.brief__citations li");
  if (li === null) {
    throw new Error("expected a citation <li> to render");
  }
  return li as HTMLElement;
}

describe("renderCitations — index-origin marker", () => {
  it("marks a citation that came from the index, and names its type", () => {
    const li = renderCitationsFor([
      { kind: "clip", title: "PR 482", itemType: "pull_request", url: "https://g.test/p/482" },
    ]);
    expect(li.textContent).toContain("from your index");
    expect(li.textContent).toContain("pull request");
  });

  it("does not mark a source the user picked themselves", () => {
    const li = renderCitationsFor([{ kind: "source", title: "A tab", url: "https://a.test" }]);
    expect(li.textContent).not.toContain("from your index");
  });

  it("marks an indexed citation with no known type, and shows no type label", () => {
    const li = renderCitationsFor([{ kind: "clip", title: "Saved" }]);
    expect(li.textContent).toContain("from your index");
  });

  it("shows no dangling separator when the type is present but renders to nothing", () => {
    // `itemType` is deliberately unvalidated — any connector string, never an
    // enum — so a malformed payload really can carry "" or "__", both of which
    // `itemTypeLabel` correctly reduces to nothing. The separator belongs to the
    // LABEL, not to the field's presence.
    for (const itemType of ["", "  ", "__"]) {
      const li = renderCitationsFor([{ kind: "clip", title: "Saved", itemType }]);
      expect(li.querySelector(".brief__cite-origin")?.textContent).toBe("from your index");
    }
  });

  it("passes an unrecognised type through without mangling it", () => {
    // The label rule is underscores-to-spaces and nothing else. An acronym must
    // survive intact: display is still a place you can misrepresent a value.
    const li = renderCitationsFor([{ kind: "clip", title: "x", itemType: "PR_review" }]);
    expect(li.textContent).toContain("PR review");
  });

  it("never renders an item id", () => {
    // A sha256 digest helps nobody: nothing in this extension accepts one as input.
    const li = renderCitationsFor([
      { kind: "clip", title: "Saved", itemId: "nimbus:clip:aa", itemType: "web_clip" },
    ]);
    expect(li.textContent).not.toContain("nimbus:clip:aa");
  });

  it("links an indexed citation's page through the same safeHttpUrl guard", () => {
    const li = renderCitationsFor([
      { kind: "clip", title: "Bad", itemType: "web_clip", url: "javascript:alert(1)" },
    ]);
    expect(li.querySelector("a")).toBeNull();
    expect(li.textContent).toContain("javascript:alert(1)");
  });
});

describe("renderBriefReport — the shared renderer (Phase 1.1)", () => {
  it("renders banner, summary, findings, gaps and shortfall, with no Save when save is false", () => {
    renderBriefReport(root, report, {
      skipped: [{ title: "C", reason: "restricted" }],
      truncated: ["A"],
      save: false,
    });
    const text = root.textContent ?? "";
    expect(root.querySelector(".brief__banner")).not.toBeNull();
    expect(text).toContain("They disagree about retries.");
    expect(text).toContain("A retries.");
    expect(text).toContain("Only 2 of 3 sources were read.");
    expect(text).toContain(sourceReasonText("restricted"));
    expect(text).toContain("Shortened to fit: A.");
    expect(root.querySelector("#save-brief")).toBeNull();
  });

  it("the page still renders Save, the saved line and a save error", () => {
    renderState(root, done());
    expect(root.querySelector("#save-brief")).not.toBeNull();
    renderState(root, done({ saveError: "expired" }));
    expect(root.querySelector(".brief__error")).not.toBeNull();
    renderState(root, done({ savedItemId: "i1" }));
    expect(root.textContent).toContain("Saved to your index.");
  });

  it("a failed state names each unread page through the plain-words reason", () => {
    renderState(root, {
      kind: "failed",
      id: "b1",
      reason: "no_sources_captured",
      hint: "h",
      skipped: [{ title: "C", reason: "empty" }],
    });
    const text = root.textContent ?? "";
    expect(text).toContain(briefFailureText("no_sources_captured", "page"));
    expect(text).toContain("h");
    expect(text).toContain("C");
    expect(text).toContain(sourceReasonText("empty"));
  });
});
