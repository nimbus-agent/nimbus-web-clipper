/** The stored switches and the transcript language. */

import {
  isIncidentsHintDismissed,
  setIncidentsHintDismissed,
} from "../../background/incidents-hint-pref.ts";
import { isIndexSearchEnabled, setIndexSearchEnabled } from "../../background/index-pref.ts";
import {
  isPrereviewHintDismissed,
  setPrereviewHintDismissed,
} from "../../background/prereview-pref.ts";
import { isPreviewEnabled, setPreviewEnabled } from "../../background/preview-pref.ts";
import { storageGet, storageSet } from "../../browser/storage.ts";
import {
  readTranscriptLangPref,
  TRANSCRIPT_LANG_KEY,
  type TranscriptLangPref,
} from "../../shared/transcript-lang.ts";
import { transcriptLangChoices } from "../transcript-lang-view.ts";
import { type CheckboxSetting, checkboxSetting } from "./checkbox-setting.ts";

// Unreadable shows the preview, as `isPreviewEnabled`'s own fail-safe does: a
// preview the user switched off is a minor annoyance, and a send without one is
// the outcome this whole surface exists to prevent.
const previewSetting = checkboxSetting({
  id: "preview-toggle",
  read: isPreviewEnabled,
  write: setPreviewEnabled,
  unreadable: true,
});

// The opposite, deliberately: an unreadable preference must never present a
// wider search as switched on, which is `isIndexSearchEnabled`'s fail-safe too.
const indexSetting = checkboxSetting({
  id: "index-toggle",
  read: isIndexSearchEnabled,
  write: setIndexSearchEnabled,
  unreadable: false,
});

// The two hint boxes are the inverse of the stored flag: checked = the grant hint
// is shown = not dismissed. Unreadable = shown, like the flags' own fail-safe.
const prereviewHintSetting = checkboxSetting({
  id: "prereview-hint-toggle",
  read: async () => !(await isPrereviewHintDismissed()),
  write: (shown) => setPrereviewHintDismissed(!shown),
  unreadable: true,
});

const incidentsHintSetting = checkboxSetting({
  id: "incidents-hint-toggle",
  read: async () => !(await isIncidentsHintDismissed()),
  write: (shown) => setIncidentsHintDismissed(!shown),
  unreadable: true,
});

function transcriptLangSelect(): HTMLSelectElement | null {
  const el = document.getElementById("transcript-lang");
  return el instanceof HTMLSelectElement ? el : null;
}

function fillTranscriptLangSelect(select: HTMLSelectElement): void {
  if (select.options.length > 0) {
    return;
  }
  for (const choice of transcriptLangChoices()) {
    select.add(new Option(choice.label, choice.value));
  }
}

/** Bumped by every user choice: a read that began before it is stale. */
let transcriptLangEdits = 0;

/**
 * An unreadable or unrecognised preference shows "browser", the default. A read
 * that a later choice overtook leaves the select alone: the choice is the newer fact.
 */
export async function refreshTranscriptLang(): Promise<void> {
  const select = transcriptLangSelect();
  if (select === null) {
    return;
  }
  fillTranscriptLangSelect(select);
  const edits = transcriptLangEdits;
  let value: TranscriptLangPref = "browser";
  try {
    value = readTranscriptLangPref(await storageGet(TRANSCRIPT_LANG_KEY));
  } catch {
    // Unreadable: shown as the default.
  }
  if (edits === transcriptLangEdits) {
    select.value = value;
  }
}

/** A rejected write must not leave the select showing a value storage does not hold. */
export async function onTranscriptLangChange(): Promise<void> {
  const select = transcriptLangSelect();
  if (select === null) {
    return;
  }
  transcriptLangEdits += 1;
  try {
    await storageSet(TRANSCRIPT_LANG_KEY, select.value);
  } catch {
    await refreshTranscriptLang();
  }
}

export const CHECKBOX_SETTINGS: readonly CheckboxSetting[] = [
  previewSetting,
  indexSetting,
  prereviewHintSetting,
  incidentsHintSetting,
];
