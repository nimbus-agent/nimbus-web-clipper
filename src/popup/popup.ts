import { isRestrictedUrl } from "../background/capture-tab.ts";
import { isPreviewEnabled } from "../background/preview-pref.ts";
import { sendMessage } from "../browser/runtime.ts";
import { injectPanel, probeContentType, runCapture } from "../browser/scripting.ts";
import { activeTab, openExtensionPage } from "../browser/tabs.ts";
import { isClipLookupResponse } from "../shared/messages.ts";
import {
  classifyPdf,
  PDF_LOCAL_TEXT,
  PDF_SELECTION_TEXT,
  type PdfDetection,
  stripFragment,
} from "../shared/pdf.ts";
import { lookupLine } from "./lookup-view.ts";
import {
  onShapeChange,
  onSuggestionClick,
  renderSuggestions,
  selectedShape,
  shapeReady,
  startShapeChoice,
  startSuggestions,
} from "./popup/choices.ts";
import { hidePreview, pendingConfirm, showPdfConfirm, showPreview } from "./popup/confirm.ts";
import { onQueueClick, refreshQueue, renderQueue } from "./popup/queue-section.ts";
import { send, sendPdf } from "./popup/send.ts";
import { markClipped, setClipButtonsDisabled, setStatus } from "./popup/status.ts";
import { showLateTags, showSavedTags, startTagBox, tagsToSend } from "./popup/tag-box.ts";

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
  if (res.savedTags !== undefined) showSavedTags(res.savedTags);
  const text = lookupLine(res, Date.now());
  const line = document.getElementById("lookup");
  if (text === null || line === null) return;
  line.textContent = text;
  line.hidden = false;
  if (res.state === "clipped") markClipped();
}

const CANNOT_CLIP_TEXT = "Nimbus can't clip browser system or store pages.";

function setHidden(id: string, hidden: boolean): void {
  const el = document.getElementById(id);
  if (el instanceof HTMLElement) {
    el.hidden = hidden;
  }
}

/** Every new clip starts with no leftover "Clip as PDF" and no leftover grant guidance. */
function resetClipStart(): void {
  setHidden("clip-as-pdf", true);
  setHidden("scope-guidance", true);
}

/** The PDF path both "Clip page" and "Clip as PDF" run: confirm if previewing, then send. */
async function startPdf(
  tabId: number,
  tabUrl: string,
  tags: readonly string[] | undefined,
): Promise<void> {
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
  const tags = tagsToSend("article");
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
  tags: readonly string[] | undefined,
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
  const tags = tagsToSend(mode);
  let tab: Awaited<ReturnType<typeof activeTab>>;
  try {
    if (mode === "article") {
      await shapeReady();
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
        ? await runCapture(tab.id, mode, selectedShape())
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

/** Chrome closes the popup when the new tab takes over. Firefox leaves it open, over the page. */
function leaveFor(page: string): void {
  openExtensionPage(page);
  window.close();
}

document.addEventListener("DOMContentLoaded", () => {
  startShapeChoice();
  startTagBox();
  startSuggestions();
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
  document.getElementById("open-brief")?.addEventListener("click", () => leaveFor("brief.html"));
  document.getElementById("options-btn")?.addEventListener("click", () => leaveFor("options.html"));
  document.getElementById("preview-confirm")?.addEventListener("click", () => {
    const p = pendingConfirm();
    hidePreview();
    if (p?.kind === "capture") {
      void send(p.capture, p.tags);
    } else if (p?.kind === "pdf") {
      void sendPdf(p.tabId, p.expectedUrl, p.tags);
    }
  });
  document.getElementById("preview-cancel")?.addEventListener("click", () => {
    hidePreview();
    showLateTags();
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
