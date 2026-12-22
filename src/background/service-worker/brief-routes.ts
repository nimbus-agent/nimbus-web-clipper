// The research-brief messages, from the brief page and the panel, and the
// collected passages the composer edits.
import type { MessageSender } from "../../browser/runtime.ts";
import { tabUrl } from "../../browser/tabs.ts";
import { isObject } from "../../shared/is-object.ts";
import {
  type BriefLogClearRequest,
  type BriefLogRequest,
  type BriefPanelLatestRequest,
  type BriefPanelStartRequest,
  type BriefSaveRequest,
  type BriefStateRequest,
  type BriefTabsRequest,
  isBriefPanelLatestRequest,
  isBriefPanelStartRequest,
  isBriefStartRequest,
  isPassageClearRequest,
  isPassageDropRequest,
} from "../../shared/messages.ts";
import { removeGroup, removePassage } from "../../shared/passage.ts";
import {
  type BriefState,
  handleBriefSave,
  handleBriefStart,
  handleBriefTabs,
} from "../brief-handlers.ts";
import { clearLog, readLog } from "../brief-log-store.ts";
import { getBriefRun, latestPanelRun } from "../brief-run-store.ts";
import { updatePassages } from "../passage-store.ts";
import { briefDeps, panelBriefDeps } from "./brief-polls.ts";
import { answers, type Route, type RoutesFor } from "./routing.ts";

const failed = (reason: string): BriefState => ({ kind: "failed", reason });

/**
 * A brief message carries an optional string `id`; one with any other `id` is
 * not one, and gets no reply. Every other field a caller might send is ignored.
 */
function isBriefShaped(v: unknown): v is { readonly kind: string; readonly id?: string } {
  if (!isObject(v)) {
    return false;
  }
  const kind = v["kind"];
  const id = v["id"];
  return (
    typeof kind === "string" &&
    kind.startsWith("brief-") &&
    (id === undefined || typeof id === "string")
  );
}

/** A route whose message must be brief-shaped as well as pass `guard`. */
function brief<M>(
  guard: (value: unknown) => value is M,
  reply: (message: M) => Promise<unknown>,
): Route<M> {
  return answers(
    (value): value is M => isBriefShaped(value) && guard(value),
    reply,
    () => failed("server_error"),
  );
}

/** The guard for a message that is nothing but its kind (and, for some, an `id`). */
function ofKind<M extends { readonly kind: string }>(kind: M["kind"]) {
  return (value: unknown): value is M => isObject(value) && value["kind"] === kind;
}

/** `brief-save` needs the id of the run to save. */
function isBriefSaveRequest(v: unknown): v is BriefSaveRequest {
  return isObject(v) && v["kind"] === "brief-save" && typeof v["id"] === "string";
}

/**
 * Bound to the sender tab like the start is: the payload's `pageUrl` must be the
 * page that tab is on now, so a content script can only read back an answer
 * about its own page — never another page's, by naming its URL.
 */
async function latestForSender(
  message: BriefPanelLatestRequest,
  sender: MessageSender,
): Promise<unknown> {
  if (sender.tabId === undefined) {
    return { run: null };
  }
  const url = await tabUrl(sender.tabId);
  if (url !== message.pageUrl) {
    return { run: null };
  }
  return { run: await latestPanelRun(url, Date.now()) };
}

/**
 * The tab is `sender.tabId` — never a payload field — so a content script can
 * only ever ask about its own tab, and only while that tab is still on the page
 * the panel is pinned to.
 */
async function startPanelBrief(
  message: BriefPanelStartRequest,
  sender: MessageSender,
): Promise<BriefState> {
  const tabId = sender.tabId;
  if (tabId === undefined) {
    return failed("no_sources");
  }
  const url = await tabUrl(tabId);
  if (url === null) {
    return failed("no_sources");
  }
  if (url !== message.pageUrl) {
    return failed("url-changed");
  }
  return handleBriefStart(panelBriefDeps, {
    kind: "brief-start",
    question: message.question,
    useIndex: message.useIndex,
    picks: [{ kind: "tab", id: tabId, url: message.pageUrl }],
  });
}

export const briefRoutes: RoutesFor<
  | "brief-panel-start"
  | "brief-panel-latest"
  | "brief-tabs"
  | "brief-start"
  | "brief-state"
  | "brief-save"
  | "brief-log"
  | "brief-log-clear"
> = {
  "brief-panel-start": answers(isBriefPanelStartRequest, startPanelBrief, () =>
    failed("server_error"),
  ),
  "brief-panel-latest": answers(isBriefPanelLatestRequest, latestForSender, () =>
    failed("server_error"),
  ),
  "brief-tabs": brief(ofKind<BriefTabsRequest>("brief-tabs"), () => handleBriefTabs(briefDeps)),
  "brief-start": brief(isBriefStartRequest, (message) => handleBriefStart(briefDeps, message)),
  "brief-state": brief(ofKind<BriefStateRequest>("brief-state"), async ({ id }) => ({
    run: id === undefined ? null : await getBriefRun(id, Date.now()),
  })),
  "brief-save": brief(isBriefSaveRequest, (message) => handleBriefSave(briefDeps, message.id)),
  "brief-log": brief(ofKind<BriefLogRequest>("brief-log"), async () => ({
    entries: await readLog(),
  })),
  "brief-log-clear": brief(ofKind<BriefLogClearRequest>("brief-log-clear"), async () => {
    await clearLog();
    return { ok: true };
  }),
};

// Every mutation goes through `updatePassages`, the store's one serialized
// read-modify-write — a menu click collecting a passage and a composer click
// dropping one can genuinely interleave.
export const passageRoutes: RoutesFor<"passage-drop" | "passage-clear"> = {
  "passage-drop": answers(
    isPassageDropRequest,
    async ({ url, at }) => ({
      ok: (
        await updatePassages((all) => ({
          ok: true,
          // No `at` means the whole page: the row's own remove, not a passage's.
          all: at === undefined ? removeGroup(all, url) : removePassage(all, url, at),
        }))
      ).ok,
    }),
    () => ({ ok: false }),
  ),
  "passage-clear": answers(
    isPassageClearRequest,
    async () => ({ ok: (await updatePassages(() => ({ ok: true, all: [] }))).ok }),
    () => ({ ok: false }),
  ),
};

/**
 * The reply to a brief or passage message that failed its guard; `null` for any
 * other message. A `brief-` kind nothing routes is answered, never left open.
 */
export function refusedBrief(message: unknown): unknown {
  if (!isObject(message)) {
    return null;
  }
  const kind = message["kind"];
  if (kind === "brief-panel-start") {
    return failed("invalid_request");
  }
  if (kind === "brief-panel-latest") {
    return { run: null };
  }
  if (kind === "passage-drop" || kind === "passage-clear") {
    return { ok: false };
  }
  if (!isBriefShaped(message)) {
    return null;
  }
  const invalid = message.kind === "brief-start" || message.kind === "brief-save";
  return failed(invalid ? "invalid_request" : "unknown_brief_message");
}
