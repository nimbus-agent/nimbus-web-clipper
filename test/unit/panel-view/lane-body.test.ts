// @vitest-environment jsdom
// A lane's body while it runs, when it is stale and when it failed.

import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { renderLaneBody } from "../../../src/panel/panel-view.ts";
import { AGENT_ERRORS } from "../../../src/shared/types.ts";
import { recordClickListeners, stopRecordingClickListeners } from "../helpers/trusted-click.ts";
import { NOW } from "./fixtures.ts";

// Save a copy, Update this copy and every confirm's Send act only on a trusted
// click (`requireTrusted`); jsdom's `.click()` is untrusted, so those controls
// are clicked through `trustedClick`.
beforeEach(() => {
  recordClickListeners();
});

afterEach(() => {
  stopRecordingClickListeners();
});

describe("renderLaneBody", () => {
  it("renders a brief as TEXT, never as markup", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "## Impact\n\n<img src=x onerror=alert(1)>\n\n- a\n- b",
      },
      NOW,
    );
    // The brief is gateway-generated and, on a configured gateway, LLM-generated.
    // Parsing it would be an XSS path from model output into a Shadow DOM over the
    // user's authenticated session.
    expect(el.querySelector("img")).toBeNull();
    expect(el.querySelector("h2")).toBeNull();
    expect(el.querySelector("li")).toBeNull();
    expect(el.textContent).toContain("<img src=x onerror=alert(1)>");
    expect(el.textContent).toContain("## Impact");
  });

  // The gateway's janitor prose is written for its CLI: "Consider cleanup." and the
  // owner's cleanup command. The extension never proposes a cleanup, so when the
  // typed answer is missing (guard rejection, byte bound) the prose is withheld.
  it("withholds the janitor's prose when the typed answer is missing", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "done",
        brief: "Idle ≥ 30d across 2 peer(s). Consider cleanup.",
        gaps: [{ category: "missing_connector", detail: "peer bob unreachable" }],
      },
      NOW,
      undefined,
      "janitor",
    );
    expect(el.textContent).not.toContain("Consider cleanup");
    expect(el.querySelector("pre")).toBeNull();
    expect(el.textContent).toContain("can't show");
    expect(el.textContent).toContain("nimbus janitor");
    expect(el.textContent).toContain("peer bob unreachable");
  });

  it("keeps the prose fallback for every other lane", () => {
    const el = renderLaneBody(
      document,
      { kind: "done", brief: "Plain answer." },
      NOW,
      undefined,
      "why",
    );
    expect(el.querySelector("pre")?.textContent).toBe("Plain answer.");
  });

  it("shows progress while running, with no result text", () => {
    const el = renderLaneBody(document, { kind: "running", runId: "r1" }, NOW);
    expect(el.textContent).toContain("Working");
  });

  it("offers Re-run on a stale run, and states why", () => {
    const seen: string[] = [];
    const el = renderLaneBody(document, { kind: "failed", reason: "stale" }, NOW, () =>
      seen.push("rerun"),
    );
    expect(el.textContent?.toLowerCase()).toContain("gone");
    (el.querySelector("button") as HTMLButtonElement).click();
    expect(seen).toEqual(["rerun"]);
  });

  // Re-run is offered for failures a retry could actually fix, and withheld for
  // ones it cannot. Offering it everywhere would invite a click that fails
  // identically; withholding it everywhere but `stale` would strand a lane on a
  // transient blip until the panel is reopened — the same dead-control shape the
  // rate-limited retry hit in the fetch slice.
  it("offers Re-run for transient failures", () => {
    // `agent_failed` belongs here: the run reached the agent and the agent could not
    // answer, which a retry may well fix. It is NOT `server_error` — the call worked.
    for (const reason of ["stale", "unreachable", "server_error", "agent_failed"] as const) {
      const el = renderLaneBody(document, { kind: "failed", reason }, NOW, () => undefined);
      expect(el.querySelector("button")).not.toBeNull();
    }
  });

  // `not_paired` is PRODUCED by the user being unpaired right now:
  // `resolveForAgent` (handlers.ts) short-circuits on its own missing connection
  // before it reads any cached run, so this state means there is no pairing — not
  // that an older one went stale. The copy must therefore say so and name pairing
  // as the remedy; the earlier "this result is from before your current pairing"
  // told an unpaired user a result existed and that it was merely out of date.
  // The button stays because the retry belongs here once pairing is done (Task 6
  // narrowed the cache short-circuit to running/done, so a Re-run re-invokes).
  it("tells an unpaired user to pair, and still offers the re-run", () => {
    const seen: string[] = [];
    const el = renderLaneBody(document, { kind: "failed", reason: "not_paired" }, NOW, () =>
      seen.push("rerun"),
    );
    const text = el.textContent?.toLowerCase() ?? "";
    expect(text).toContain("pair");
    expect(text).toContain("options");
    // Must not claim a result exists, nor that it is merely stale.
    expect(text).not.toContain("out of date");
    expect(text).not.toContain("before your current pairing");
    (el.querySelector("button") as HTMLButtonElement).click();
    expect(seen).toEqual(["rerun"]);
  });

  it("shows the gateway's own explanation as text, never parsed", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "failed",
        reason: "agent_failed",
        detail: "<img src=x onerror=alert(1)> no LLM configured",
      },
      NOW,
      () => undefined,
    );
    // The tag-stripped substring alone would also pass a lossy sanitiser — assert
    // the raw markup survives verbatim in textContent, same discriminator as the
    // brief's own XSS test above.
    expect(el.textContent).toContain("<img src=x onerror=alert(1)> no LLM configured");
    expect(el.textContent).toContain("no LLM configured");
    expect(el.querySelector("img")).toBeNull();
  });

  it("still states something when the gateway gave no explanation", () => {
    const el = renderLaneBody(
      document,
      { kind: "failed", reason: "agent_failed" },
      NOW,
      () => undefined,
    );
    expect(el.textContent?.trim().length ?? 0).toBeGreaterThan(0);
  });

  it("withholds Re-run where retrying cannot help, and says what would", () => {
    // Each of these needs a different action on ANOTHER surface first — re-pair,
    // grant a scope, index the page, or a gateway that has the surface at all. A
    // Re-run button would just fail again. `not_paired` is NOT here: see the
    // dedicated test above for why it is the one exception.
    for (const reason of [
      "unauthorized",
      "insufficient_scope",
      "unsupported",
      "not_resolved",
      "no_term",
      "no_resource",
    ] as const) {
      const el = renderLaneBody(document, { kind: "failed", reason }, NOW, () => undefined);
      expect(el.querySelector("button")).toBeNull();
      expect(el.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });

  it("names the agents scope on a scope failure, not resolve or fetch", () => {
    const el = renderLaneBody(
      document,
      {
        kind: "failed",
        reason: "insufficient_scope",
        scopeGap: { label: "chrome", required: "agents", granted: ["clip", "resolve"] },
      },
      NOW,
    );
    expect(el.textContent).toContain("nimbus clip scopes chrome --set clip,resolve,agents");
  });

  // C2.1's done-when: never a silent empty lane.
  it("renders a stated reason for every failure, never nothing", () => {
    for (const reason of [
      "not_paired",
      "unauthorized",
      "unsupported",
      "not_resolved",
      "no_term",
      "no_resource",
      "agent_failed",
      "unreachable",
      "server_error",
    ] as const) {
      const el = renderLaneBody(document, { kind: "failed", reason }, NOW);
      expect(el.textContent?.trim().length ?? 0).toBeGreaterThan(0);
    }
  });

  // These four reasons exist BECAUSE collapsing them told users falsehoods. The
  // generic "every failure states something" loop cannot catch a regression here:
  // a false-but-non-empty string passes it. Assert the PROPERTY, not the exact
  // wording, so a future rewrite stays free while the false claim stays caught.
  it("never claims the page is unindexed for not_resolved — it also covers the ambiguous case", () => {
    const el = renderLaneBody(
      document,
      { kind: "failed", reason: "not_resolved" },
      NOW,
      () => undefined,
    );
    const text = el.textContent?.toLowerCase() ?? "";
    expect(text).not.toContain("hasn't indexed");
    expect(text).not.toContain("not indexed");
  });

  // `no_term` is about the INPUT, not the page and not the gateway. Saying
  // "couldn't pin this page to one indexed item" for a missing selection would
  // send the user off to fix a page that is fine.
  it("blames neither the page nor the gateway for a missing term", () => {
    const el = renderLaneBody(
      document,
      { kind: "failed", reason: "no_term" },
      NOW,
      () => undefined,
    );
    const text = el.textContent?.toLowerCase() ?? "";
    expect(text).toContain("select");
    expect(text).not.toContain("indexed item");
    expect(text).not.toContain("gateway");
  });

  it("blames the gateway for unsupported and the page for not_resolved, never the reverse", () => {
    const gateway = renderLaneBody(
      document,
      { kind: "failed", reason: "unsupported" },
      NOW,
      () => undefined,
    );
    const page = renderLaneBody(
      document,
      { kind: "failed", reason: "not_resolved" },
      NOW,
      () => undefined,
    );
    expect(gateway.textContent?.toLowerCase()).toContain("gateway");
    expect(page.textContent?.toLowerCase()).not.toContain("gateway");
  });

  it("does not report a finished-and-failed run as an error — the call succeeded", () => {
    const el = renderLaneBody(
      document,
      { kind: "failed", reason: "agent_failed" },
      NOW,
      () => undefined,
    );
    expect(el.textContent?.toLowerCase()).not.toContain("error");
  });

  // The strongest guard, and the one that survives every rewording: no two reasons
  // may render the same sentence. Collapsing any two is how each of this branch's
  // copy bugs began.
  it("asks for a resource id when a resource lane had none", () => {
    const el = renderLaneBody(
      document,
      { kind: "failed", reason: "no_resource" },
      NOW,
      () => undefined,
    );
    expect(el.textContent).toContain("Select a resource id first — this lane needs one.");
    expect(el.querySelector("button")).toBeNull();
  });

  it("gives every AgentError its own distinct copy", () => {
    const seen = new Map<string, string>();
    for (const reason of AGENT_ERRORS) {
      const text = (
        renderLaneBody(document, { kind: "failed", reason }, NOW, () => undefined).textContent ?? ""
      ).trim();
      expect(text.length).toBeGreaterThan(0);
      const clash = seen.get(text);
      expect(clash, `"${reason}" renders the same text as "${clash}"`).toBeUndefined();
      seen.set(text, reason);
    }
  });
});
