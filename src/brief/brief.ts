// src/brief/brief.ts
// The brief page. Sends messages, renders what comes back.
//
// It never calls the gateway and it never polls: the service worker owns the run
// (one poller, and it is not here), so this file holds no timers and no fetch.
//
// Every send goes through `sendMessage` from the browser seam, typed as
// `ExtensionRequest` — the same way popup.ts and options.ts send. A raw
// `chrome.runtime.sendMessage` here would take `unknown`, which is how a
// breaking change to `BriefStartRequest` once got past the compiler.
import type { BriefState } from "../background/brief-handlers.ts";
import { isIndexSearchEnabled, setIndexSearchEnabled } from "../background/index-pref.ts";
import { onPermissionsAdded } from "../browser/permissions.ts";
import { addBroadcastListener, sendMessage } from "../browser/runtime.ts";
import type { CandidateTab } from "../browser/tabs.ts";
import { BRIEF_CAPS } from "../shared/brief.ts";
import { isObject } from "../shared/is-object.ts";
import type { BriefPick, PassageClearRequest, PassageDropRequest } from "../shared/messages.ts";
import { groupKey, type PassageGroup } from "../shared/passage.ts";
import { type BriefPreviewSource, buildBriefPreview } from "../shared/preview.ts";
import { renderPreview } from "../shared/preview-view.ts";
import { parseAskTab } from "./ask-param.ts";
import {
  applyPickLimit,
  type ComposerRow,
  composerRows,
  pickId,
  renderComposer,
  renderState,
  sourceCountText,
} from "./brief-view.ts";

/** Pick ids, never parsed — see `pickId`. A row's own id is what goes in and
 *  what comes out, so this file needs no knowledge of the two prefixes. */
const selected = new Set<string>();
/** Urls the user switched back to whole-page mode. Page state, not stored: it
 *  is a choice about THIS composition, and it dies with the page. */
const wholePage = new Set<string>();
let named: readonly CandidateTab[] = [];
let passages: readonly PassageGroup[] = [];
let hiddenCount = 0;
let questions: readonly string[] = [];
let enumerationFailed = false;
let question = "";
/** Whether this brief will also search the gateway's index — the sticky
 *  preference, read at start-up and written back on every toggle. */
let useIndex = false;
/**
 * What is in the custom-question box, kept apart from `question`.
 *
 * `question` is whichever question is in play, suggested or typed; this is only
 * the typed text, so a picked suggestion never reappears as though the user had
 * written it. It goes into the model so a repaint redraws it — the composer now
 * repaints mid-compose whenever the collection changes.
 */
let customQuestion = "";

/**
 * The tab the palette's "Ask about this page" was chosen on (`?tab=`), until the
 * first tab list is in. Applied ONCE: a later reload (focus, a permission grant)
 * never re-ticks a page the user has since unticked.
 */
let askTab: number | null = null;
/**
 * Whether the custom-question box is open. Kept here, not only in the DOM,
 * because every tab-list reload redraws the composer — an "Ask about this page"
 * box that collapsed when the user switched back to this tab would break the
 * feature's one promise. Synced from the <details> toggle, so a box the user
 * closes stays closed.
 */
let customOpen = false;
/** Focus the question box after the next paint — the paint that applies the ask. */
let focusCustom = false;
/** Shown until the user changes a pick; see `ASK_TAB_GONE`. */
let notice: string | undefined;

const ASK_TAB_FULL = `You already have the most sources a brief takes (${BRIEF_CAPS.maxSources}). Untick one to add the page you asked about.`;

const ASK_TAB_GONE =
  "The page you asked about can't be read any more — it navigated or closed. Pick a tab below, or ask again from the page.";

/**
 * The last `done` state, retained so a later save failure can be shown WITHOUT
 * discarding the brief the user is reading. `save-failed` carries no report —
 * the worker may no longer hold one — so merging it here is what keeps the
 * report on screen.
 */
let lastDone: Extract<BriefState, { kind: "done" }> | null = null;

function root(id: string): HTMLElement {
  const node = document.getElementById(id);
  if (node === null) {
    throw new Error(`missing #${id}`);
  }
  return node;
}

function show(state: BriefState): void {
  if (state.kind === "done") {
    lastDone = state;
    renderState(root("state"), state);
    return;
  }
  if (state.kind === "save-failed" && lastDone !== null) {
    renderState(root("state"), { ...lastDone, saveError: state.reason });
    return;
  }
  renderState(root("state"), state);
}

/** The rows the composer is showing, in its order. */
function rows(): readonly ComposerRow[] {
  return composerRows({ named, passages, wholePage });
}

/**
 * Pick the row that covers the asked-about tab — whole page, because the user
 * asked about the page, not about passages they once collected from it.
 *
 * Not `tab:<id>` directly: the composer shows one row per page (two tabs on one
 * URL share the first one's row), and a page with collected passages renders as
 * a passages row unless it is in `wholePage`. A pick id no row carries would be
 * swept by `paint()` before the user ever saw it.
 */
function applyAskTab(): void {
  // A failed enumeration says nothing about the page: it is not consumed, and
  // the next good list applies it, rather than blaming the page for our failure.
  if (askTab === null || enumerationFailed) {
    return;
  }
  const id = askTab;
  askTab = null;
  const tab = named.find((t) => t.id === id);
  if (tab === undefined) {
    notice = ASK_TAB_GONE;
    return;
  }
  // The cap is the user's own picks' to fill: the ask never displaces one, and
  // never lands on top of a full selection. Reachable when the ask waited out a
  // failed tab list while the user picked collected passages.
  if (selected.size >= BRIEF_CAPS.maxSources) {
    notice = ASK_TAB_FULL;
    return;
  }
  const key = groupKey(tab.url);
  wholePage.add(key);
  // The row for a URL is keyed by the FIRST named tab on it (`composerRows`
  // dedupes by group key), and with the key in `wholePage` it is a tab row.
  for (const t of named) {
    if (groupKey(t.url) === key) {
      selected.add(pickId({ kind: "tab", tab: t, group: null }));
      break;
    }
  }
  customOpen = true;
  focusCustom = true;
}

/**
 * The picked rows, IN DISPLAYED ORDER — not in the order they were ticked.
 *
 * The preview and the run payload are both built from this one list, so the
 * order the user reads is the order the gateway is told. Deriving it from the
 * displayed rows also means a pick whose row is gone can never be sent.
 */
function pickedRows(): readonly ComposerRow[] {
  return rows().filter((row) => selected.has(pickId(row)));
}

function sourceFor(row: ComposerRow): BriefPreviewSource {
  return row.kind === "tab"
    ? { title: row.tab.title, url: row.tab.url }
    : {
        title: row.group.title,
        url: row.group.url,
        // The presence of `passages` is what marks this an excerpt set; the
        // preview needs no second flag.
        passages: row.group.passages.map((p) => p.text),
      };
}

function pickFor(row: ComposerRow): BriefPick {
  return row.kind === "tab"
    ? { kind: "tab", id: row.tab.id }
    : { kind: "passages", url: row.group.url };
}

function showPreview(): void {
  const sources = pickedRows().map(sourceFor);
  const panel = root("preview");
  if (sources.length === 0 || question === "") {
    panel.hidden = true;
    return;
  }
  panel.hidden = false;
  const body = root("preview-body");
  body.replaceChildren(renderPreview(document, buildBriefPreview({ question, sources, useIndex })));
}

/**
 * Draw the composer from current state.
 *
 * Two prunes first, both about not stranding something the user can still see a
 * reason for.
 *
 * A whole-page url with no matching tab is released: the mode means "capture
 * this tab at start", so without a tab it is not a mode but a stale flag — and
 * leaving it set would keep that page's passages out of the list with no control
 * anywhere naming the url that would clear it.
 *
 * Then picks whose row has gone are dropped — a tab closed, a page's passages
 * removed — because the cap counter reads `selected.size` and must describe what
 * is on the screen, not what was ticked before the last refresh.
 */
function paint(): void {
  // Iterated directly, not over a copy: a Set iterator tolerates deleting the
  // entry it is standing on — removed entries are simply skipped, and nothing
  // here re-adds one, which is the only case that would revisit a key.
  for (const url of wholePage) {
    if (!named.some((t) => groupKey(t.url) === url)) {
      wholePage.delete(url);
    }
  }
  const live = new Set(rows().map(pickId));
  for (const id of selected) {
    if (!live.has(id)) {
      selected.delete(id);
    }
  }
  const hadFocus = document.activeElement?.id === "custom-question";
  renderComposer(root("composer"), {
    named,
    hiddenCount,
    questions,
    selected,
    passages,
    wholePage,
    customQuestion,
    enumerationFailed,
    useIndex,
    openCustom: customOpen,
    ...(notice === undefined ? {} : { notice }),
  });
  // The redraw replaced the textarea; hand focus to the new one if the old one
  // had it, or if this is the paint that applied the ask.
  if (focusCustom || hadFocus) {
    focusCustom = false;
    document.getElementById("custom-question")?.focus();
  }
  showPreview();
}

interface TabsAnswer {
  readonly named?: CandidateTab[];
  readonly hiddenCount?: number;
  readonly questions?: string[];
  readonly enumerationFailed?: boolean;
  readonly passages?: PassageGroup[];
}

async function loadTabs(): Promise<void> {
  const res: unknown = await sendMessage({ kind: "brief-tabs" });
  if (typeof res !== "object" || res === null) {
    return;
  }
  // A `BriefState` came back, which for this message means the worker's router
  // caught a rejection: `{kind:"failed", reason:"server_error"}`. Read as a
  // `TabsAnswer` it is an empty browser, and the composer would then state "No
  // open tabs on sites you have granted page access to" — a claim about the
  // browser nothing here can support, beside a collection the user may believe
  // they lost. A failed enumeration is not an empty one, so it renders as the
  // error it is, over whatever was last drawn.
  if ("kind" in res) {
    enumerationFailed = true;
    paint();
    return;
  }
  const data = res as TabsAnswer;
  named = data.named ?? [];
  passages = data.passages ?? [];
  hiddenCount = data.hiddenCount ?? 0;
  questions = data.questions ?? [];
  enumerationFailed = data.enumerationFailed === true;
  applyAskTab();
  paint();
}

/**
 * Switch one row between its passages and the whole page.
 *
 * The pick MOVES rather than being dropped: the user asked for a different mode
 * of the same page, not to unselect it. Both directions come through here — the
 * passages row offers "use the whole page instead", and the tab row it becomes
 * offers "use its passages instead" — so the switch is a choice, not a one-way
 * door. Offered only where a tab is open, so a url with no matching tab is a
 * no-op rather than a mode with nothing to capture.
 */
function toggleWholePage(url: string): void {
  const tab = named.find((t) => groupKey(t.url) === url);
  const group = passages.find((g) => g.url === url);
  if (tab === undefined || group === undefined) {
    return;
  }
  const asWhole = wholePage.has(url);
  const asTab = { kind: "tab", tab, group } as const;
  const asPassages = { kind: "passages", group, tab } as const;
  const from = pickId(asWhole ? asTab : asPassages);
  const to = pickId(asWhole ? asPassages : asTab);
  if (asWhole) {
    wholePage.delete(url);
  } else {
    wholePage.add(url);
  }
  if (selected.delete(from)) {
    selected.add(to);
  }
  paint();
}

/**
 * Mutate the collection, then re-read it.
 *
 * Re-read rather than patched in place: the store is the authority, and a local
 * guess at what a refused write left behind is exactly the drift that makes a
 * consent surface untrustworthy.
 */
async function mutate(req: PassageDropRequest | PassageClearRequest): Promise<void> {
  await sendMessage(req);
  await loadTabs();
}

function onButtonClick(target: HTMLButtonElement): void {
  const asked = target.dataset["question"];
  if (asked !== undefined) {
    question = asked;
    showPreview();
    return;
  }
  if (target.id === "clear-passages") {
    void mutate({ kind: "passage-clear" }).catch(() => undefined);
    return;
  }
  const url = target.dataset["url"];
  if (url === undefined) {
    return;
  }
  if (target.classList.contains("brief__mode")) {
    toggleWholePage(url);
    return;
  }
  if (target.classList.contains("brief__drop-row")) {
    void mutate({ kind: "passage-drop", url }).catch(() => undefined);
    return;
  }
  const at = Number(target.dataset["at"]);
  if (target.classList.contains("brief__drop") && Number.isInteger(at)) {
    void mutate({ kind: "passage-drop", url, at }).catch(() => undefined);
  }
}

root("composer").addEventListener("click", (ev) => {
  const target = ev.target;
  if (target instanceof HTMLInputElement && target.id === "use-index") {
    useIndex = target.checked;
    void setIndexSearchEnabled(useIndex);
    showPreview();
    return;
  }
  if (target instanceof HTMLInputElement && target.type === "checkbox") {
    // The box's value IS the pick id — no lookup, and nothing to parse.
    if (target.checked) {
      selected.add(target.value);
    } else {
      selected.delete(target.value);
    }
    // A pick change answers the notice; the tick does not repaint, so the
    // element goes as well as the state.
    notice = undefined;
    root("composer").querySelector(".brief__notice")?.remove();
    // The counter is the only thing a tick changes, so it is updated in place
    // rather than by redrawing — a redraw would recreate the custom-question box
    // and lose what the user is typing in it.
    const count = root("composer").querySelector(".brief__count");
    if (count !== null) {
      count.textContent = sourceCountText(selected.size);
    }
    // The cap is enforced at the boxes, not at Send: over the cap
    // `isBriefStartRequest` refuses the whole request and the page can only
    // print `invalid_request` at the end of a composition.
    applyPickLimit(root("composer"), selected.size);
    showPreview();
    return;
  }
  if (target instanceof HTMLButtonElement) {
    onButtonClick(target);
  }
});

// `toggle` does not bubble, so the composer listens in the capture phase. A
// render that opens the box programmatically fires it too, which keeps the
// state in step either way.
root("composer").addEventListener(
  "toggle",
  (ev) => {
    const target = ev.target;
    if (target instanceof HTMLDetailsElement && target.classList.contains("brief__custom")) {
      customOpen = target.open;
    }
  },
  true,
);

root("composer").addEventListener("input", (ev) => {
  const target = ev.target;
  if (target instanceof HTMLTextAreaElement && target.id === "custom-question") {
    // The raw value is kept for the redraw and the trimmed one for the request:
    // trimming what is redrawn would eat a space the moment it is typed.
    customQuestion = target.value;
    question = target.value.trim();
    showPreview();
  }
});

root("run").addEventListener("click", () => {
  void sendMessage({
    kind: "brief-start",
    question,
    picks: pickedRows().map(pickFor),
    useIndex,
  })
    .then((res: unknown) => {
      if (typeof res === "object" && res !== null && "kind" in res) {
        show(res as BriefState);
      }
    })
    .catch(() => undefined);
});

// The Save button is created by `renderState`, so it is bound by DELEGATION on a
// container that outlives it rather than by id after each render.
root("state").addEventListener("click", (ev) => {
  const target = ev.target;
  if (!(target instanceof HTMLButtonElement) || target.id !== "save-brief") {
    return;
  }
  const id = lastDone?.id;
  if (id === undefined) {
    return;
  }
  target.disabled = true;
  void sendMessage({ kind: "brief-save", id })
    .then((res: unknown) => {
      if (typeof res === "object" && res !== null && "kind" in res) {
        show(res as BriefState);
      }
    })
    .catch(() => {
      // Re-enabled rather than left dead: an unreachable worker is retryable,
      // and a control stuck disabled is the failure mode this guards against.
      target.disabled = false;
    });
});

// A broadcast carries a `state`. A message with the same kind and no state is
// another surface's poll REQUEST — a content script's `sendMessage` reaches
// every extension page, not only the worker, so the panel's `brief-state { id }`
// (Phase 1.1) lands here too. It is not addressed to this page and must not
// repaint it.
addBroadcastListener((msg: unknown) => {
  if (isObject(msg) && msg["kind"] === "brief-state" && isObject(msg["state"])) {
    show(msg["state"] as BriefState);
  }
});

// Returning from Options must not need a manual reload — the grant may have
// added tabs this composer could not name a moment ago.
onPermissionsAdded(() => {
  void loadTabs().catch(() => undefined);
});
window.addEventListener("focus", () => {
  void loadTabs().catch(() => undefined);
});

async function start(): Promise<void> {
  askTab = parseAskTab(window.location.search);
  try {
    useIndex = await isIndexSearchEnabled();
  } catch {
    useIndex = false; // fail off — same rule as the store itself
  }
  await loadTabs();
}

// Not a top-level `await` (S7785), and it cannot be one: esbuild bundles this page
// with `format: "iife"` (esbuild.mjs), and that format rejects top-level await as a
// build error ("Top-level await is currently not supported with the "iife" output
// format"). The marker must stay a TRAILING comment on the reported line: Sonar
// anchors NOSONAR to the issue's own line, and ignores one written above it.
void start().catch(() => undefined); // NOSONAR S7785: the "iife" build rejects top-level await
