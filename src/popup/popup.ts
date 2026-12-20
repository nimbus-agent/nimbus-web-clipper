import { getCaptureShape, setCaptureShape } from "../background/capture-shape-pref.ts";
import { isRestrictedUrl } from "../background/capture-tab.ts";
import { isPreviewEnabled } from "../background/preview-pref.ts";
import { readTagHistory } from "../background/tag-history-store.ts";
import { sendMessage } from "../browser/runtime.ts";
import { injectPanel, probeContentType, runCapture } from "../browser/scripting.ts";
import { activeTab, openExtensionPage } from "../browser/tabs.ts";
import { buildClipPayload, parseTags } from "../shared/clip.ts";
import { CLIP_ERROR_TEXT, QUEUED_TEXT, RATE_LIMITED_TEXT } from "../shared/clip-messages.ts";
import { FALLBACK_SAVED, FALLBACK_UPDATED } from "../shared/fallback-wording.ts";
import {
  type ClipResponse,
  isClipLookupResponse,
  isClipPdfResponse,
  isClipResponse,
  isQueueResponse,
} from "../shared/messages.ts";
import {
  classifyPdf,
  PDF_DOWNLOADING_TEXT,
  PDF_LOCAL_TEXT,
  PDF_SELECTION_TEXT,
  type PdfDetection,
  pdfFailureLine,
  pdfSuccessLine,
  stripFragment,
} from "../shared/pdf.ts";
import { pdfConfirm } from "../shared/pdf-view.ts";
import { buildClipPreview } from "../shared/preview.ts";
import { renderPreview } from "../shared/preview-view.ts";
import { TRANSCRIPT_SAVED, TRANSCRIPT_UPDATED } from "../shared/transcript-wording.ts";
import {
  type CaptureResult,
  type CaptureShape,
  isCaptureShape,
  type ScopeGap,
} from "../shared/types.ts";
import { lookupLine } from "./lookup-view.ts";
import { scopeGuidance } from "./pdf-view.ts";
import { renderQueueList } from "./queue-view.ts";
import { appendTag, suggestTags } from "./tag-suggestions.ts";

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
let pending:
  | { kind: "capture"; capture: CaptureResult; tags: string[] }
  | { kind: "pdf"; tabId: number; expectedUrl: string; tags: string[] }
  | null = null;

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
  pending = { kind: "capture", capture, tags };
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

/** The PDF twin of `showPreview`: a short confirm instead of a clip preview. */
function showPdfConfirm(tabId: number, expectedUrl: string, tags: string[]): void {
  const section = document.getElementById("preview");
  const body = document.getElementById("preview-body");
  if (!(section instanceof HTMLElement) || body === null) {
    void sendPdf(tabId, expectedUrl, tags);
    return;
  }
  pending = { kind: "pdf", tabId, expectedUrl, tags };
  body.replaceChildren(pdfConfirm(document, expectedUrl));
  section.hidden = false;
  setComposerEnabled(false);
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
 * take several seconds) or a PDF request and — with no preview to decide on — the
 * send settle.
 */
function setClipButtonsDisabled(disabled: boolean): void {
  for (const id of ["clip-page", "clip-selection", "clip-as-pdf"]) {
    const button = document.getElementById(id);
    if (button instanceof HTMLButtonElement) {
      button.disabled = disabled;
    }
  }
}

function savedStatusMessage(
  res: Extract<ClipResponse, { ok: true }>,
  capture: CaptureResult,
): string {
  const updated = res.status === "updated";
  if (res.bookmarked) {
    return "Saved as a bookmark.";
  }
  if (capture.transcript !== undefined) {
    return updated ? TRANSCRIPT_UPDATED : TRANSCRIPT_SAVED;
  }
  if (capture.fallback !== undefined) {
    return updated ? FALLBACK_UPDATED[capture.fallback] : FALLBACK_SAVED[capture.fallback];
  }
  return updated ? "Updated in Nimbus." : "Saved to Nimbus.";
}

function failedStatusMessage(res: Extract<ClipResponse, { ok: false }>): string {
  // rate_limited is queued too, but it must not read as "Nimbus is down" — so it
  // is checked BEFORE the generic queued wording.
  if (res.reason === "rate_limited") {
    return RATE_LIMITED_TEXT;
  }
  if (res.queued === true) {
    return QUEUED_TEXT;
  }
  return CLIP_ERROR_TEXT[res.reason] ?? "Couldn't save this page.";
}

async function send(capture: CaptureResult, tags: string[]): Promise<void> {
  const res = await sendMessage({ kind: "clip", capture, tags });
  if (!isClipResponse(res)) {
    setStatus("Unexpected response.");
    return;
  }
  if (res.ok) {
    setStatus(savedStatusMessage(res, capture));
    markClipped();
  } else {
    setStatus(failedStatusMessage(res));
    await refreshQueue();
  }
}

const CANNOT_CLIP_TEXT = "Nimbus can't clip browser system or store pages.";

function setHidden(id: string, hidden: boolean): void {
  const el = document.getElementById(id);
  if (el instanceof HTMLElement) {
    el.hidden = hidden;
  }
}

function currentTags(): string[] {
  const tagsInput = document.getElementById("tags");
  return tagsInput instanceof HTMLInputElement ? parseTags(tagsInput.value) : [];
}

/** Every new clip starts with no leftover "Clip as PDF" and no leftover grant guidance. */
function resetClipStart(): void {
  setHidden("clip-as-pdf", true);
  setHidden("scope-guidance", true);
}

function showScopeGuidance(gap: ScopeGap | undefined): void {
  const box = document.getElementById("scope-guidance");
  if (box === null) {
    return;
  }
  box.replaceChildren(scopeGuidance(document, gap));
  box.hidden = false;
}

async function sendPdf(tabId: number, expectedUrl: string, tags: string[]): Promise<void> {
  setClipButtonsDisabled(true);
  setStatus(PDF_DOWNLOADING_TEXT);
  let res: unknown;
  try {
    res = await sendMessage({ kind: "clip-pdf", tabId, expectedUrl, tags });
  } catch {
    res = undefined;
  } finally {
    setClipButtonsDisabled(false);
  }
  if (!isClipPdfResponse(res)) {
    setStatus("Unexpected response.");
    return;
  }
  if (res.ok) {
    setStatus(pdfSuccessLine(res.success));
    markClipped();
    return;
  }
  const bookmark = res.bookmark ?? null;
  setStatus(pdfFailureLine(res.reason, bookmark));
  if (res.reason === "insufficient_scope") {
    showScopeGuidance(res.scopeGap);
  }
  const queued = bookmark?.ok === false && bookmark.queued === true;
  if (bookmark?.ok === true || queued) {
    markClipped();
  }
  if (queued) {
    await refreshQueue();
  }
}

/** The PDF path both "Clip page" and "Clip as PDF" run: confirm if previewing, then send. */
async function startPdf(tabId: number, tabUrl: string, tags: string[]): Promise<void> {
  // Unchecked for length on purpose: an over-long URL still reaches the worker,
  // which answers `url_too_long`.
  const expectedUrl = stripFragment(tabUrl);
  if (await isPreviewEnabled()) {
    showPdfConfirm(tabId, expectedUrl, tags);
  } else {
    await sendPdf(tabId, expectedUrl, tags);
  }
}

/**
 * True from the moment a clip gesture starts until its path settles. "Clip as PDF"
 * only disables the buttons once its request is sent, which is after `activeTab()`
 * has resolved, and `sendPdf`'s own `finally` re-enables them before a page clip's
 * gesture has settled — a fast double click would otherwise start two posts, and
 * the second one's `finally` would re-enable the buttons under the first.
 */
let clipGestureInFlight = false;

async function onClipAsPdf(): Promise<void> {
  if (clipGestureInFlight) {
    return;
  }
  clipGestureInFlight = true;
  try {
    await runClipAsPdf();
  } finally {
    clipGestureInFlight = false;
  }
}

async function runClipAsPdf(): Promise<void> {
  resetClipStart();
  const tags = currentTags();
  let tab: Awaited<ReturnType<typeof activeTab>>;
  try {
    tab = await activeTab();
  } catch {
    setStatus(CANNOT_CLIP_TEXT);
    return;
  }
  if (isRestrictedUrl(tab.url)) {
    setStatus(CANNOT_CLIP_TEXT);
    return;
  }
  await startPdf(tab.id, tab.url, tags);
}

async function clip(mode: "article" | "selection"): Promise<void> {
  if (clipGestureInFlight) {
    return;
  }
  clipGestureInFlight = true;
  setClipButtonsDisabled(true);
  try {
    await runClip(mode);
  } finally {
    setClipButtonsDisabled(false);
    clipGestureInFlight = false;
  }
}

async function handlePdfDetection(
  detection: PdfDetection,
  mode: "article" | "selection",
  tab: { id: number; url: string },
  tags: string[],
): Promise<boolean> {
  if (detection === "local-pdf") {
    setStatus(PDF_LOCAL_TEXT);
    return true;
  }
  if (detection === "pdf") {
    if (mode === "selection") {
      setStatus(PDF_SELECTION_TEXT);
    } else {
      await startPdf(tab.id, tab.url, tags);
    }
    return true;
  }
  if (detection === "unknown") {
    setStatus(CANNOT_CLIP_TEXT);
    // Only the user knows the tab is a PDF; offer it on a page clip, over http(s) only.
    if (mode === "article" && /^https?:/i.test(tab.url)) {
      setHidden("clip-as-pdf", false);
    }
    return true;
  }
  return false;
}

async function runClip(mode: "article" | "selection"): Promise<void> {
  resetClipStart();
  setStatus("Clipping…");
  const tags = currentTags();
  let tab: Awaited<ReturnType<typeof activeTab>>;
  try {
    if (mode === "article") {
      await shapeReady;
    }
    tab = await activeTab();
  } catch {
    setStatus(CANNOT_CLIP_TEXT);
    return;
  }
  if (isRestrictedUrl(tab.url)) {
    setStatus(CANNOT_CLIP_TEXT);
    return;
  }
  const detection = classifyPdf(tab.url, await probeContentType(tab.id));
  if (await handlePdfDetection(detection, mode, tab, tags)) {
    return;
  }
  let capture: Awaited<ReturnType<typeof runCapture>>;
  try {
    capture =
      mode === "article"
        ? await runCapture(tab.id, mode, selectedShape)
        : await runCapture(tab.id, mode);
  } catch {
    setStatus(CANNOT_CLIP_TEXT);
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
  document.getElementById("clip-as-pdf")?.addEventListener("click", () => void onClipAsPdf());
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
    if (p?.kind === "capture") {
      void send(p.capture, p.tags);
    } else if (p?.kind === "pdf") {
      void sendPdf(p.tabId, p.expectedUrl, p.tags);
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
