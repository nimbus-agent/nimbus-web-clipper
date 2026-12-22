// @vitest-environment jsdom
// Every kind of ledger row.

import { beforeEach, describe, expect, it } from "vitest";
import { actionLabel, renderLedger } from "../../../src/ledger/ledger-view.ts";
import type { EgressRow } from "../../../src/shared/egress.ts";
import { model, row } from "./model.ts";

let root: HTMLElement;

beforeEach(() => {
  // replaceChildren, not innerHTML — this file asserts the view never parses
  // text as markup, so it should not reach for the parser itself either.
  document.body.replaceChildren();
  root = document.createElement("div");
  document.body.append(root);
});

describe("every ledger row kind", () => {
  function renderAll(others: EgressRow[], ourLabel = "my-browser"): string {
    renderLedger(
      root,
      model({ scope: "all", ourLabel, partition: { ours: [], others, unattributable: [] } }),
    );
    return root.textContent ?? "";
  }

  it("names an outside agent by its own label, never its capture id", () => {
    const text = renderAll([
      row({
        sourceType: "task",
        sourceId: "agent:cap_abc",
        payloadSummary: '{"agent":{"label":"Claude Code"}}',
      }),
    ]);
    expect(text).toContain("Outside agent · Claude Code");
    expect(text).not.toContain("cap_abc");
    expect(root.querySelector(".ledger__agent")).not.toBeNull();
  });

  it("says Outside agent without a label when the summary carries none", () => {
    const text = renderAll([
      row({ sourceType: "task", sourceId: "agent:cap_abc", payloadSummary: "{}" }),
    ]);
    expect(root.querySelector(".ledger__agent")?.textContent).toBe("Outside agent");
    expect(text).not.toContain("cap_abc");
  });

  it("shows no client for a task row's session id", () => {
    const text = renderAll([row({ sourceType: "task", sourceId: "sess-42" })]);
    expect(text).not.toContain("sess-42");
    expect(root.querySelector(".ledger__client")).toBeNull();
    expect(text).toContain("Connector action");
  });

  it("names a model call and its model, not a client", () => {
    const text = renderAll([
      row({ sourceType: "model", sourceId: "gpt-x", method: "model.generate" }),
    ]);
    expect(text).toContain("Model call");
    expect(root.querySelector(".ledger__source")?.textContent).toBe("Model · gpt-x");
    expect(root.querySelector(".ledger__client")).toBeNull();
  });

  it("names a generated tool's request", () => {
    const text = renderAll([row({ sourceType: "tool", sourceId: "tool-7", method: "fetch" })]);
    expect(text).toContain("Generated tool request");
    expect(root.querySelector(".ledger__source")?.textContent).toBe("Tool · tool-7");
  });

  it("names an MCP client's agent brief", () => {
    const text = renderAll([
      row({ sourceType: "mcp", sourceId: "client-1", method: "agents.why" }),
    ]);
    expect(text).toContain("Agent brief (MCP)");
    expect(root.querySelector(".ledger__source")?.textContent).toBe("MCP client · client-1");
    expect(root.querySelector(".ledger__client")).toBeNull();
  });

  it("shows a chat post without its hashed channel", () => {
    const text = renderAll([
      row({ sourceType: "chatops", sourceId: "h4sh", method: "slack.post" }),
    ]);
    expect(text).toContain("Chat post");
    expect(text).not.toContain("h4sh");
  });

  it("shows a registry fetch with no attribution cell", () => {
    const text = renderAll([
      row({ sourceType: "registry", sourceId: null, method: "registry.fetch" }),
    ]);
    expect(text).toContain("Extension registry fetch");
    expect(text).not.toContain("Not attributable");
  });

  it("names the bookkeeping markers and never shows their ids", () => {
    const text = renderAll([
      row({ id: 3, sourceType: "boot", sourceId: "cov-vector" }),
      row({ id: 2, sourceType: "prune", sourceId: "boundary-hash" }),
      row({ id: 1, sourceType: "degraded", sourceId: "lost-x" }),
    ]);
    expect(text).toContain("Gateway started");
    expect(text).toContain("Retention prune");
    expect(text).toContain("Recovery marker");
    for (const id of ["cov-vector", "boundary-hash", "lost-x"]) {
      expect(text).not.toContain(id);
    }
  });

  it("says Not attributable only for a caller-bearing row with no sourceId", () => {
    renderLedger(
      root,
      model({
        scope: "all",
        partition: {
          ours: [],
          others: [row({ id: 3, sourceType: "model", sourceId: null })],
          unattributable: [
            row({ id: 2, sourceType: "mcp", sourceId: null }),
            row({ id: 1, sourceType: "task", sourceId: null }),
          ],
        },
      }),
    );
    expect(root.querySelectorAll(".ledger__unattributed")).toHaveLength(2);
    expect(root.textContent).not.toContain("null");
  });

  it("tags an incident-linked action as text, never a link", () => {
    const text = renderAll([
      row({
        sourceType: "task",
        sourceId: "sess-1",
        payloadSummary: '{"incident":{"id":"inc-7","version":1}}',
      }),
    ]);
    expect(root.querySelector(".ledger__incident")?.textContent).toBe("Incident inc-7");
    expect(text).toContain("Incident inc-7");
    expect(root.querySelector("a")).toBeNull();
  });

  it("tags a standing-rule approval with its rule", () => {
    renderAll([
      row({
        sourceType: "task",
        sourceId: "sess-1",
        hitlStatus: "standing_approved",
        payloadSummary: '{"standingFire":{"ruleId":"r-9","fireId":"f-1"}}',
      }),
    ]);
    expect(root.querySelector(".ledger__standing")?.textContent).toBe("Standing rule · r-9");
    renderAll([
      row({
        sourceType: "task",
        sourceId: "sess-1",
        hitlStatus: "standing_approved",
        payloadSummary: "{}",
      }),
    ]);
    expect(root.querySelector(".ledger__standing")?.textContent).toBe("Standing rule");
  });

  it("shows no standing-rule tag unless the row was standing-approved", () => {
    renderAll([
      row({
        sourceType: "task",
        sourceId: "sess-1",
        hitlStatus: "approved",
        payloadSummary: '{"standingFire":{"ruleId":"r-9","fireId":"f-1"}}',
      }),
    ]);
    expect(root.querySelector(".ledger__standing")).toBeNull();
  });

  it("shows no tag for a truncated summary", () => {
    const text = renderAll([
      row({
        sourceType: "task",
        sourceId: "sess-1",
        payloadSummary: '{"incident":{"id":"inc-7"…[truncated]',
      }),
    ]);
    expect(text).not.toContain("Incident");
  });

  it("names an unknown source type in text and never in a class", () => {
    const hostile = 'x" onclick="y';
    const text = renderAll([row({ sourceType: hostile, sourceId: null })]);
    expect(text).toContain(`Other (${hostile})`);
    expect(actionLabel(row({ sourceType: hostile }))).toBe(`Other (${hostile})`);
    for (const node of root.querySelectorAll("*")) {
      expect(node.className).not.toContain("onclick");
    }
    expect(root.querySelector(".ledger__action--other")).not.toBeNull();
  });

  it("keeps a browser labelled agent:work's own rows as its own", () => {
    renderLedger(
      root,
      model({
        scope: "ours",
        ourLabel: "agent:work",
        partition: { ours: [row({ sourceId: "agent:work" })], others: [], unattributable: [] },
      }),
    );
    expect(root.textContent).not.toContain("Outside agent");
    expect(root.querySelector(".ledger__client")).toBeNull();
  });

  it("renders an http/sync-only ledger as before", () => {
    renderLedger(
      root,
      model({
        scope: "all",
        partition: {
          ours: [row({ id: 4 })],
          others: [
            row({ id: 3, sourceId: "my-editor", destination: "jira" }),
            row({ id: 1, sourceType: "sync", sourceId: "my-editor", method: "items.fetch" }),
          ],
          unattributable: [row({ id: 2, sourceType: "sync", sourceId: null, method: "sync.run" })],
        },
      }),
    );
    const text = root.textContent ?? "";
    for (const s of [
      "Agent run",
      "Background sync",
      "Targeted fetch",
      "my-editor",
      "Not attributable",
    ]) {
      expect(text).toContain(s);
    }
    expect(text).not.toContain("Other");
    expect(text).not.toContain("Outside agent");
  });
});
