// What the worker's replies about a question say, as views. The replies cross a
// message boundary, so every field is narrowed here before the section draws it.
import { isBriefReport } from "../../shared/brief-report.ts";
import { isObject } from "../../shared/is-object.ts";
import type { AskView } from "./ask-view.ts";

/** What a stored run says, narrowed from the worker's reply. */
export type RunOutcome =
  | { readonly kind: "running" }
  | { readonly kind: "done"; readonly view: AskView }
  | { readonly kind: "failed"; readonly view: AskView };

export function failed(reason: string): AskView {
  return { kind: "failed", reason };
}

function truncatedOf(run: Record<string, unknown>): readonly string[] {
  const t = run["truncated"];
  return Array.isArray(t) ? t.filter((x): x is string => typeof x === "string") : [];
}

/** A `{ run }` reply's run, as an outcome. `null` for anything unreadable. */
export function outcomeOf(run: unknown): RunOutcome | null {
  if (!isObject(run) || !isObject(run["phase"])) {
    return null;
  }
  const phase = run["phase"];
  if (phase["kind"] === "running" || phase["kind"] === "feeding") {
    return { kind: "running" };
  }
  if (phase["kind"] === "done" && isBriefReport(phase["report"])) {
    return {
      kind: "done",
      view: { kind: "done", report: phase["report"], truncated: truncatedOf(run) },
    };
  }
  if (phase["kind"] === "failed" && typeof phase["reason"] === "string") {
    return { kind: "failed", view: failed(phase["reason"]) };
  }
  return null;
}

/** What the status region says for a view; empty while composing. */
export function announcement(view: AskView): string {
  if (view.kind === "running") {
    return view.started ? "Your gateway is writing the answer." : "Reading this page…";
  }
  if (view.kind === "done") {
    return "The answer is ready.";
  }
  return view.kind === "failed" ? "The question couldn't be answered." : "";
}

function skippedOf(v: unknown): readonly { title: string; reason: string }[] {
  if (!Array.isArray(v)) {
    return [];
  }
  return v.filter(
    (s): s is { title: string; reason: string } =>
      isObject(s) && typeof s["title"] === "string" && typeof s["reason"] === "string",
  );
}

/** A start reply (a `BriefState`), as the view to show and the run to poll. */
export function startOutcome(reply: unknown): { view: AskView; pollId?: string } {
  if (!isObject(reply)) {
    return { view: failed("server_error") };
  }
  if (reply["kind"] === "running" && typeof reply["id"] === "string") {
    return { view: { kind: "running", started: true }, pollId: reply["id"] };
  }
  if (reply["kind"] === "done" && isBriefReport(reply["report"])) {
    return { view: { kind: "done", report: reply["report"], truncated: truncatedOf(reply) } };
  }
  if (reply["kind"] === "failed" && typeof reply["reason"] === "string") {
    const skipped = skippedOf(reply["skipped"]);
    const hint = reply["hint"];
    return {
      view: {
        kind: "failed",
        reason: reply["reason"],
        ...(typeof hint === "string" ? { hint } : {}),
        ...(skipped.length === 0 ? {} : { skipped }),
      },
    };
  }
  return { view: failed("server_error") };
}
