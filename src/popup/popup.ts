import { getCaptureShape, setCaptureShape } from "../background/capture-shape-pref.ts";
import { isPreviewEnabled } from "../background/preview-pref.ts";
import { readTagHistory } from "../background/tag-history-store.ts";
import { sendMessage } from "../browser/runtime.ts";
import { injectPanel, runCapture } from "../browser/scripting.ts";
import { activeTab, openExtensionPage } from "../browser/tabs.ts";
import { buildClipPayload, parseTags } from "../shared/clip.ts";
import { FALLBACK_SAVED, FALLBACK_UPDATED } from "../shared/fallback-wording.ts";
import { type ClipResponse, isClipLookupResponse, isQueueResponse } from "../shared/messages.ts";
import { buildClipPreview } from "../shared/preview.ts";
import { renderPreview } from "../shared/preview-view.ts";
import { TRANSCRIPT_SAVED, TRANSCRIPT_UPDATED } from "../shared/transcript-wording.ts";
import { type CaptureResult, type CaptureShape, isCaptureShape } from "../shared/types.ts";
import { lookupLine } from "./lookup-view.ts";
import { renderQueueList } from "./queue-view.ts";
import { appendTag, suggestTags } from "./tag-suggestions.ts";

const RATE_LIMITED_MESSAGE = "Nimbus is busy — queued, will retry shortly.";

const CLIP_MESSAGES: Record<string, string> = {
  not_paired: "Pair a browser first (Options).",
  unauthorized: "Pairing expired — re-pair in Options.",
  invalid_request: "Couldn't save this page.",
  payload_too_large: "Too large for Nimbus to save.",
  unreachable: "Can't reach Nimbus — is the gateway running?",
  server_error: "Nimbus had an error saving this.",
};

function isClipResponse(v: unknown): v is ClipResponse {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "clip";
}

function setStatus(text: string): void {
  const el = document.getElementById("status");
  if (el !== null) {
    el.textContent = text;
  }
}

/**
 * What was captured and shown, waiting on the user's yes.
 *
 * Holds the CAPTURE AND TAGS, not just the built payload — `send` transmits
 * `{ kind: "clip", capture, tags }`, so it must use exactly the values the
 * preview was built from. Re-reading the tags input at send time would let a
 * user edit tags after the preview and send something the preview never showed:
 * the preview would be a lie about the one field the user most likely changed.
 */
let pending: { capture: CaptureResult; tags: string[] } | null = null;

/**
 * The shape "Clip page" will capture in. Seeded by the stored default, then
 * owned by the control: `userChose` marks a choice made in this popup, so the
 * (async) initial read can never overwrite it, and `shapeReady` is what a click
 * awaits so an instant click still sees the stored default.
 */
let selectedShape: CaptureShape = "readable";
let userChose = false;
let shapeReady: Promise<void> = Promise.resolve();

function shapeRadios(): NodeListOf<HTMLInputElement> {
  return document.querySelectorAll<HTMLInputElement>('input[name="capture-shape"]');
}

function showShape(shape: CaptureShape): void {
  for (const radio of shapeRadios()) {
    radio.checked = radio.value === shape;
  }
}

/** A failed read leaves the control on readable — the shape every clip had before. */
async function loadShape(): Promise<void> {
  const stored = await getCaptureShape().catch((): CaptureShape => "readable");
  if (!userChose) {
    selectedShape = stored;
    showShape(stored);
  }
}

function onShapeChange(event: Event): void {
  const value = event.target instanceof HTMLInputElement ? event.target.value : undefined;
  if (!isCaptureShape(value)) {
    return;
  }
  userChose = true;
  selectedShape = value;
  void setCaptureShape(value).catch(() => undefined);
}

/**
 * The remembered tags, read once per boot. `historyLoad` numbers the boot so a
 * read that resolves after a newer DOMContentLoaded is discarded.
 */
let tagHistory: string[] = [];
let historyLoad = 0;

/** Chips for the live `#tags` value; the fieldset is hidden when nothing matches. */
function renderSuggestions(): void {
  const box = document.getElementById("tag-suggestions");
  const tags = document.getElementById("tags");
  if (box === null || !(tags instanceof HTMLInputElement)) {
    return;
  }
  const chips = suggestTags(tagHistory, tags.value).map((tag) => {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.textContent = tag;
    chip.title = tag;
    return chip;
  });
  box.replaceChildren(...chips);
  box.hidden = chips.length === 0;
}

async function loadSuggestions(load: number): Promise<void> {
  const history = await readTagHistory().catch((): string[] => []);
  if (load === historyLoad) {
    tagHistory = history;
    renderSuggestions();
  }
}

function onSuggestionClick(event: Event): void {
  const tags = document.getElementById("tags");
  if (!(event.target instanceof HTMLButtonElement) || !(tags instanceof HTMLInputElement)) {
    return;
  }
  tags.value = appendTag(tags.value, event.target.title);
  renderSuggestions();
  tags.focus();
}

/** The controls that must not be reachable while a decision is pending. */
function setComposerEnabled(on: boolean): void {
  const actions = document.querySelector(".popup__actions");
  const tags = document.getElementById("tags");
  const shape = document.getElementById("capture-shape");
  const suggestions = document.getElementById("tag-suggestions");
  if (suggestions instanceof HTMLFieldSetElement) {
    // Also covers chips rendered late, after a preview opened.
    suggestions.disabled = !on;
  }
  if (actions instanceof HTMLElement) {
    actions.hidden = !on;
  }
  if (shape instanceof HTMLFieldSetElement) {
    // Disabled with the rest of the composer, so the shape cannot disagree with
    // the clip the preview is showing.
    shape.disabled = !on;
  }
  if (tags instanceof HTMLInputElement) {
    // Disabled, not hidden: the tags stay READABLE so the user can check them
    // against the preview, but cannot be edited into disagreeing with it.
    tags.disabled = !on;
  }
}

function hidePreview(): void {
  const section = document.getElementById("preview");
  if (section instanceof HTMLElement) {
    section.hidden = true;
  }
  pending = null;
  setComposerEnabled(true);
}

function showPreview(capture: CaptureResult, tags: string[]): void {
  const section = document.getElementById("preview");
  const body = document.getElementById("preview-body");
  if (!(section instanceof HTMLElement) || body === null) {
    // No preview UI in the DOM — send rather than silently dropping the clip.
    void send(capture, tags);
    return;
  }
  pending = { capture, tags };
  body.replaceChildren(
    renderPreview(
      document,
      buildClipPreview(
        buildClipPayload(capture, tags, Date.now()),
        capture.canonicalRejected,
        capture.shape,
        capture.transcript,
        capture.fallback,
      ),
    ),
  );
  section.hidden = false;
  setComposerEnabled(false);
  // Clears any leftover "Cancelled — nothing was sent." from a previous round,
  // so the status line never describes the last decision while asking for a new one.
  setStatus("");
}

/** Once the page is in Nimbus, clipping it again updates that copy — say so. */
function markClipped(): void {
  const button = document.getElementById("clip-page");
  if (button !== null) button.textContent = "Update clip";
}

/**
 * Never-clip-twice (architecture.md, "never-clip-twice"): ask, once, whether this page is already in
 * Nimbus, and say so under the title. Silent on every failure — the worker
 * already folds them into `none` — and never in the way of a clip.
 */
async function showLookup(): Promise<void> {
  let pageUrl: string;
  try {
    pageUrl = (await activeTab()).url;
  } catch {
    return;
  }
  if (!pageUrl.startsWith("http://") && !pageUrl.startsWith("https://")) return;
  const res = await sendMessage({ kind: "clip-lookup", pageUrl }).catch(() => undefined);
  if (!isClipLookupResponse(res)) return;
  const text = lookupLine(res, Date.now());
  const line = document.getElementById("lookup");
  if (text === null || line === null) return;
  line.textContent = text;
  line.hidden = false;
  if (res.state === "clipped") markClipped();
}

/**
 * The clip buttons, held off from the click until the capture (a video page can
 * take several seconds) and — with no preview to decide on — the send settle.
 */
function setClipButtonsDisabled(disabled: boolean): void {
  for (const id of ["clip-page", "clip-selection"]) {
    const button = document.getElementById(id);
    if (button instanceof HTMLButtonElement) {
      button.disabled = disabled;
    }
  }
}

async function send(capture: CaptureResult, tags: string[]): Promise<void> {
  const res = await sendMessage({ kind: "clip", capture, tags });
  if (!isClipResponse(res)) {
    setStatus("Unexpected response.");
    return;
  }
  if (res.ok) {
    let savedMessage: string;
    const transcript = capture.transcript !== undefined;
    const fallback = capture.fallback;
    const updated = res.status === "updated";
    if (res.bookmarked) {
      savedMessage = "Saved as a bookmark.";
    } else if (transcript) {
      savedMessage = updated ? TRANSCRIPT_UPDATED : TRANSCRIPT_SAVED;
    } else if (fallback !== undefined) {
      savedMessage = updated ? FALLBACK_UPDATED[fallback] : FALLBACK_SAVED[fallback];
    } else {
      savedMessage = updated ? "Updated in Nimbus." : "Saved to Nimbus.";
    }
    setStatus(savedMessage);
    markClipped();
  } else {
    // rate_limited is queued too, but it must not read as "Nimbus is down" — so it
    // is checked BEFORE the generic queued wording.
    let message: string;
    if (res.reason === "rate_limited") {
      message = RATE_LIMITED_MESSAGE;
    } else if (res.queued === true) {
      message = "Saved offline — will sync when Nimbus is back.";
    } else {
      message = CLIP_MESSAGES[res.reason] ?? "Couldn't save this page.";
    }
    setStatus(message);
    await refreshQueue();
  }
}

async function clip(mode: "article" | "selection"): Promise<void> {
  setClipButtonsDisabled(true);
  try {
    await clipOnce(mode);
  } finally {
    setClipButtonsDisabled(false);
  }
}

async function clipOnce(mode: "article" | "selection"): Promise<void> {
  setStatus("Clipping…");
  const tagsInput = document.getElementById("tags");
  const tags = tagsInput instanceof HTMLInputElement ? parseTags(tagsInput.value) : [];
  let capture: Awaited<ReturnType<typeof runCapture>>;
  try {
    if (mode === "article") {
      await shapeReady;
    }
    const tab = await activeTab();
    capture =
      mode === "article"
        ? await runCapture(tab.id, mode, selectedShape)
        : await runCapture(tab.id, mode);
  } catch {
    setStatus("Nimbus can't clip browser system or store pages.");
    return;
  }
  if (mode === "selection" && capture.body === "") {
    setStatus("Select some text first.");
    return;
  }
  if (await isPreviewEnabled()) {
    showPreview(capture, tags);
  } else {
    await send(capture, tags);
  }
}

async function showRelated(): Promise<void> {
  try {
    const tab = await activeTab();
    await injectPanel(tab.id);
    window.close();
  } catch {
    setStatus("Nimbus can't show related on browser system pages.");
  }
}

function renderQueue(res: unknown): void {
  const section = document.getElementById("queue");
  const list = document.getElementById("queue-list");
  const count = document.getElementById("queue-count");
  if (!(section instanceof HTMLElement) || list === null || count === null) {
    return;
  }
  if (!isQueueResponse(res) || res.items.length === 0) {
    section.hidden = true;
    return;
  }
  section.hidden = false;
  count.textContent = String(res.items.length);
  list.replaceChildren(renderQueueList(document, res.items, Date.now()));
}

async function refreshQueue(): Promise<void> {
  renderQueue(await sendMessage({ kind: "queue-list" }));
}

async function onQueueClick(event: MouseEvent): Promise<void> {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) {
    return;
  }
  const url = target.dataset["url"];
  if (url === undefined) {
    return;
  }
  if (target.classList.contains("queue__retry")) {
    renderQueue(await sendMessage({ kind: "queue-retry", url }));
  } else if (target.classList.contains("queue__remove")) {
    renderQueue(await sendMessage({ kind: "queue-remove", url }));
  }
}

document.addEventListener("DOMContentLoaded", () => {
  userChose = false;
  selectedShape = "readable";
  shapeReady = loadShape();
  tagHistory = [];
  historyLoad += 1;
  renderSuggestions();
  void loadSuggestions(historyLoad);
  document.getElementById("tags")?.addEventListener("input", renderSuggestions);
  document.getElementById("tag-suggestions")?.addEventListener("click", onSuggestionClick);
  document.getElementById("capture-shape")?.addEventListener("change", onShapeChange);
  document.getElementById("clip-page")?.addEventListener("click", () => void clip("article"));
  document
    .getElementById("clip-selection")
    ?.addEventListener("click", () => void clip("selection"));
  document.getElementById("show-related")?.addEventListener("click", () => void showRelated());
  // Opens in a TAB, never in this popup: the popup is destroyed on blur and a
  // brief run outlives it, so composing here would lose the run on the first
  // click away. Click-driven rather than a `commands` entry — C1.5 exists
  // because `suggested_key` is a suggestion the browser may silently decline.
  document.getElementById("open-brief")?.addEventListener("click", () => {
    openExtensionPage("brief.html");
  });
  document.getElementById("preview-confirm")?.addEventListener("click", () => {
    const p = pending;
    hidePreview();
    if (p !== null) {
      void send(p.capture, p.tags);
    }
  });
  document.getElementById("preview-cancel")?.addEventListener("click", () => {
    hidePreview();
    setStatus("Cancelled — nothing was sent.");
  });
  document.getElementById("queue-list")?.addEventListener("click", (event) => {
    if (event instanceof MouseEvent) {
      void onQueueClick(event);
    }
  });
  document.getElementById("queue-retry-all")?.addEventListener("click", () => {
    void (async () => renderQueue(await sendMessage({ kind: "queue-retry" })))();
  });
  void refreshQueue();
  void showLookup();
});
