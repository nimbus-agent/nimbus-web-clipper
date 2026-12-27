/** The composer: the question, the picked sources and the collected passages. */

import type { CandidateTab } from "../../browser/tabs.ts";
import { BRIEF_CAPS } from "../../shared/brief.ts";
import { el } from "../../shared/dom.ts";
import { groupKey, type PassageGroup } from "../../shared/passage.ts";

export type ComposerModel = {
  readonly named: readonly CandidateTab[];
  readonly hiddenCount: number;
  readonly questions: readonly string[];
  /** Pick ids — `tab:<id>` or `passages:<url>`. One namespace, so a toggle
   *  identifies its own kind without a lookup. */
  readonly selected: ReadonlySet<string>;
  readonly passages: readonly PassageGroup[];
  /** Urls the user switched back to whole-page mode. */
  readonly wholePage?: ReadonlySet<string>;
  /**
   * What the user has typed into the custom-question box.
   *
   * Carried in the MODEL rather than restored after the fact, so a re-render is
   * idempotent: the same model draws the same composer whoever calls it. The
   * page repaints mid-compose now — dropping a passage re-reads the store — and
   * a redraw that forgot this would wipe a question the user is still writing.
   * Kept apart from the chosen question: picking a suggested one must not make
   * that text appear as though they had typed it.
   */
  readonly customQuestion?: string;
  /** See `TabCandidates.enumerationFailed` — rendered, not logged. */
  readonly enumerationFailed?: boolean;
  /** Whether this brief will also search the gateway's index. */
  readonly useIndex: boolean;
  /**
   * Open the custom-question box even though it is empty — the one paint that
   * applies "Ask about this page", whose next step is typing. A focused input
   * inside a closed `<details>` shows nothing.
   */
  readonly openCustom?: boolean;
  /** A status line above the sources: something to know, not something that
   *  failed — so never the `brief__error` banner. */
  readonly notice?: string;
};

/**
 * One row of the composer: a page, and which of the two things it offers.
 *
 * `tab` on a passages row is the open tab that page is showing, or null when it
 * has none. `group` on a TAB row is the collection this page has that the user
 * switched away from, or null when it has none — it is what the row needs to
 * offer the way back, and a tab row that never had passages has nothing to
 * return to.
 */
export type ComposerRow =
  | { readonly kind: "tab"; readonly tab: CandidateTab; readonly group: PassageGroup | null }
  | {
      readonly kind: "passages";
      readonly group: PassageGroup;
      readonly tab: CandidateTab | null;
    };

/**
 * The rows this composer shows, in the order it shows them.
 *
 * Exported and pure because the page needs the SAME order to build the preview
 * and the run payload: what is listed is what is sent, in that sequence. A
 * second copy of this loop in brief.ts would be a second copy of the one-row-
 * per-page rule, which is exactly the drift the fragment-stripped key exists to
 * prevent.
 *
 * ONE row per page key, whichever kind that row turns out to be. The same page
 * can be open in two tabs — plainly, or as two fragments of one document — and
 * both resolve to one key. Emitting a row per TAB would put two rows for one
 * page in a list whose whole job is "here is what goes", and picking both would
 * declare one page twice in `sources`: `declare()` sends `tab.url` for a tab
 * pick and `group.url` for a passages pick, so the two rows would send
 * `http://h/a#one` and `http://h/a`, which the gateway canonicalises to the same
 * identity. That is the defect the fragment-stripped group key exists to
 * prevent, arriving through a second door.
 *
 * A row switched to whole-page mode renders as a plain tab row, which is exactly
 * what "use the whole page instead" means — and that row CARRIES THE CONTROL
 * BACK, because a switch with no return path would hide the passages the user
 * collected by hand for the rest of the session with nothing naming them.
 *
 * A group in `wholePage` with no named tab is not in whole-page mode in any
 * sense that means anything: the mode is "capture this tab at start", and there
 * is no tab. So it renders as its passages row rather than vanishing. The page
 * prunes such an entry from `wholePage` before it renders, so this is the floor
 * rather than the usual path.
 */
export function composerRows(model: {
  readonly named: readonly CandidateTab[];
  readonly passages: readonly PassageGroup[];
  readonly wholePage?: ReadonlySet<string>;
}): readonly ComposerRow[] {
  const byKey = new Map(model.passages.map((g) => [g.url, g]));
  const whole = model.wholePage ?? new Set<string>();
  const rows: ComposerRow[] = [];
  const seen = new Set<string>();
  for (const tab of model.named) {
    const key = groupKey(tab.url);
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    const group = byKey.get(key);
    if (group === undefined || whole.has(group.url)) {
      rows.push({ kind: "tab", tab, group: group ?? null });
      continue;
    }
    rows.push({ kind: "passages", group, tab });
  }
  for (const group of model.passages) {
    if (!seen.has(group.url)) {
      rows.push({ kind: "passages", group, tab: null });
    }
  }
  return rows;
}

/** The one place a pick id is spelled. The page compares and stores these
 *  strings; it never parses them, so the two prefixes stay an implementation
 *  detail of this module. */
export function pickId(row: ComposerRow): string {
  return row.kind === "tab" ? `tab:${row.tab.id}` : `passages:${row.group.url}`;
}

/** Exported so ticking a box can refresh the counter WITHOUT redrawing the
 *  composer: a redraw would recreate the custom-question box the user may be
 *  typing in, and a tick changes nothing else on the page. */
export function sourceCountText(picked: number): string {
  return `${picked} of ${BRIEF_CAPS.maxSources} sources`;
}

/**
 * At the cap, the boxes that are NOT ticked stop accepting one.
 *
 * The counter alone would happily read "21 of 20 sources" and let the user send
 * it — and `isBriefStartRequest` rejects a pick list over the cap WHOLE, so the
 * page would print a bare `invalid_request` under "Couldn't finish this brief"
 * after everything was composed. (`handleBriefStart`'s own `slice` never runs:
 * the guard refuses before it.) Refusing the twenty-first tick says the same
 * thing one click earlier, at the control that caused it, and leaves every
 * ticked box live so the user can trade one source for another.
 *
 * Exported and applied from two places for one reason: `renderComposer` calls it
 * after a redraw, and the page calls it after a tick — which deliberately does
 * NOT redraw, because that would recreate the custom-question box mid-sentence.
 */
export function applyPickLimit(root: HTMLElement, picked: number): void {
  const full = picked >= BRIEF_CAPS.maxSources;
  // Scoped to the row list: the cap is about declared sources, and the index
  // checkbox below it is neither declared nor fed, so it must never be disabled
  // by this.
  for (const box of root.querySelectorAll<HTMLInputElement>(
    '.brief__tabs input[type="checkbox"]',
  )) {
    box.disabled = full && !box.checked;
  }
}

function pickBox(value: string, checked: boolean): HTMLInputElement {
  const box = document.createElement("input");
  box.type = "checkbox";
  box.value = value;
  box.checked = checked;
  return box;
}

function iconButton(
  className: string,
  text: string,
  data: Record<string, string>,
): HTMLButtonElement {
  const button = el("button", text, className);
  button.type = "button";
  for (const [key, value] of Object.entries(data)) {
    button.dataset[key] = value;
  }
  return button;
}

function tabRow(
  row: Extract<ComposerRow, { kind: "tab" }>,
  selected: ReadonlySet<string>,
): HTMLElement {
  const item = el("li", undefined, "brief__tab");
  const label = el("label");
  const id = pickId(row);
  label.appendChild(pickBox(id, selected.has(id)));
  label.appendChild(el("span", row.tab.title, "brief__tab-title"));
  label.appendChild(el("span", row.tab.url, "brief__tab-url"));
  item.appendChild(label);

  // The way BACK, and the reason whole-page mode is a choice rather than a
  // one-way door: without it the passages the user collected by hand would
  // disappear from the composer for the rest of the session, with no control
  // carrying their url and nothing saying they still exist.
  if (row.group !== null) {
    item.appendChild(iconButton("brief__mode", "Use its passages instead", { url: row.group.url }));
  }
  return item;
}

/** The passages held for one page, each removable, plus the row's own controls. */
function passageRow(
  row: Extract<ComposerRow, { kind: "passages" }>,
  selected: ReadonlySet<string>,
): HTMLElement {
  const group = row.group;
  const item = el("li", undefined, "brief__tab brief__tab--passages");
  const label = el("label");
  const id = pickId(row);
  label.appendChild(pickBox(id, selected.has(id)));
  label.appendChild(el("span", group.title, "brief__tab-title"));
  const n = group.passages.length;
  label.appendChild(el("span", `${n} ${n === 1 ? "passage" : "passages"}`, "brief__tab-count"));
  label.appendChild(el("span", group.url, "brief__tab-url"));
  item.appendChild(label);

  // Offered ONLY when the tab is open: whole-page mode means "capture this tab
  // at start", so on a closed tab it would be a dead control.
  if (row.tab !== null) {
    item.appendChild(iconButton("brief__mode", "Use the whole page instead", { url: group.url }));
  }

  const list = el("ul", undefined, "brief__passages");
  for (const passage of group.passages) {
    const line = el("li");
    // textContent via `el` — passage text is page content, never markup.
    line.appendChild(el("span", passage.text, "brief__passage-text"));
    line.appendChild(
      iconButton("brief__drop", "Remove", { url: group.url, at: String(passage.at) }),
    );
    list.appendChild(line);
  }
  item.appendChild(list);
  item.appendChild(iconButton("brief__drop-row", "Remove page", { url: group.url }));
  return item;
}

/**
 * The line for the open tabs that are not listed.
 *
 * A COUNT, never a name. Without host permission the url is withheld, so there
 * is nothing honest to print — and an inline permissions.request would need
 * exactly those origins.
 */
function hiddenTabsNote(count: number): HTMLElement {
  return el(
    "p",
    `${count} other open ${count === 1 ? "tab is" : "tabs are"} not listed: ${count === 1 ? "it is" : "they are"} on sites you haven't granted page access to (grant it in Options to include them), or ${count === 1 ? "a browser page" : "browser pages"} such as a new tab.`,
    "brief__note",
  );
}

export function renderComposer(root: HTMLElement, model: ComposerModel): void {
  root.replaceChildren();

  root.appendChild(el("h2", "Pick the pages"));

  if (model.notice !== undefined) {
    const notice = el("p", model.notice, "brief__notice");
    notice.setAttribute("role", "status");
    root.appendChild(notice);
  }

  // A failed enumeration is not an empty one. Saying "no eligible tabs" here
  // would be a false statement about the browser rather than an honest one about
  // us, and it is the only place this failure can be reported.
  //
  // It reports the TABS and stops there — it no longer returns. A passage group
  // needs no tab: its text was captured when the user highlighted it, and the
  // run path feeds it without touching `listTabs`. Hiding the collection behind
  // a tab failure would deny the user sources that are sitting in storage and
  // are perfectly usable. Those rows carry no whole-page control, because no tab
  // is named — already the right behaviour for a group whose tab has closed.
  if (model.enumerationFailed === true) {
    root.appendChild(
      el("p", "Couldn't read your open tabs. Reload this page to try again.", "brief__error"),
    );
  }

  const list = el("ul", undefined, "brief__tabs");
  for (const row of composerRows(model)) {
    list.appendChild(
      row.kind === "tab" ? tabRow(row, model.selected) : passageRow(row, model.selected),
    );
  }
  root.appendChild(list);

  // Not said when the enumeration FAILED: the error line above already accounts
  // for the empty list, and saying both would claim two different reasons for it.
  if (model.named.length === 0 && model.enumerationFailed !== true) {
    root.appendChild(
      el("p", "No open tabs on sites you have granted page access to.", "brief__note"),
    );
  }

  if (model.hiddenCount > 0) {
    root.appendChild(hiddenTabsNote(model.hiddenCount));
  }

  // Both kinds count against ONE cap: the gateway's source cap is about sources,
  // and a set of passages is a source.
  root.appendChild(el("p", sourceCountText(model.selected.size), "brief__count"));

  // A checkbox, NOT a row in the list above: the rows are things this client
  // captures and feeds, and the index is neither — the gateway supplies those
  // bodies. Putting it in the list would also enrol it in the source cap, which
  // is about declared sources.
  const indexLabel = el("label", undefined, "brief__index");
  const indexBox = document.createElement("input");
  indexBox.type = "checkbox";
  indexBox.id = "use-index";
  indexBox.checked = model.useIndex;
  indexLabel.appendChild(indexBox);
  indexLabel.appendChild(el("span", "Also search what Nimbus has indexed"));
  // Visible helper text, never a tooltip: the disclosure that reaches the user at
  // Send arrives after they have composed. This one is at the moment of choosing.
  indexLabel.appendChild(
    el(
      "span",
      "Adds up to 8 matching items from your index as extra sources. Your question is what gets searched.",
      "brief__index-hint",
    ),
  );
  root.appendChild(indexLabel);

  if (model.passages.length > 0) {
    const clear = el("button", "Clear collected passages", "brief__clear");
    clear.type = "button";
    clear.id = "clear-passages";
    root.appendChild(clear);
  }

  root.appendChild(el("h2", "Ask"));
  const questions = el("ul", undefined, "brief__questions");
  for (const q of model.questions) {
    const item = el("li");
    const button = el("button", q, "brief__question");
    button.type = "button";
    button.dataset["question"] = q;
    item.appendChild(button);
    questions.appendChild(item);
  }
  root.appendChild(questions);

  // A collapsed control, not a warning. The non-goal this serves is about which
  // affordance LEADS; someone who arrived with a specific question in mind should
  // reach it in one click and meet no friction there.
  const details = el("details", undefined, "brief__custom");
  details.appendChild(el("summary", "Ask your own question"));
  const input = document.createElement("textarea");
  input.id = "custom-question";
  input.rows = 3;
  const typed = model.customQuestion ?? "";
  input.value = typed;
  details.appendChild(input);
  // Opened when there is text, because restoring the words into a collapsed
  // disclosure would look exactly like losing them — and when the page was
  // opened to ask about one page, whose next step is typing.
  details.open = typed !== "" || model.openCustom === true;
  root.appendChild(details);

  // Last, because it reads the boxes this render just created.
  applyPickLimit(root, model.selected.size);
}
