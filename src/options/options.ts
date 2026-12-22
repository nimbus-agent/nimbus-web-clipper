import { openExtensionPage } from "../browser/tabs.ts";
import { onCheckBindings, refreshBindings } from "./options/bindings-section.ts";
import {
  disarmUnpair,
  discover,
  onUnpairClick,
  pair,
  refreshConnection,
  refreshShortcuts,
} from "./options/pairing-section.ts";
import {
  CHECKBOX_SETTINGS,
  onTranscriptLangChange,
  refreshTranscriptLang,
} from "./options/preferences.ts";
import {
  addSurface,
  fillProductPicker,
  onAmbientChange,
  onSurfaceClick,
  refreshSurfaces,
} from "./options/surfaces-section.ts";
import {
  onClearBriefLog,
  onForgetTags,
  refreshBriefLog,
  refreshLedgerSummary,
} from "./options/trust-section.ts";

document.addEventListener("DOMContentLoaded", () => {
  fillProductPicker();
  document.getElementById("discover")?.addEventListener("click", () => void discover());
  document.getElementById("pair")?.addEventListener("click", () => void pair());
  document.getElementById("unpair")?.addEventListener("click", () => void onUnpairClick());
  document.getElementById("unpair-cancel")?.addEventListener("click", () => disarmUnpair());
  document.getElementById("surface-add")?.addEventListener("click", () => void addSurface());
  document
    .getElementById("bindings-check")
    ?.addEventListener("click", () => void onCheckBindings());
  document
    .getElementById("surface-list")
    ?.addEventListener("click", (event) => void onSurfaceClick(event));
  document
    .getElementById("surface-list")
    ?.addEventListener("change", (event) => void onAmbientChange(event));
  for (const setting of CHECKBOX_SETTINGS) {
    document.getElementById(setting.id)?.addEventListener("change", () => {
      void setting.change();
    });
  }
  document.getElementById("transcript-lang")?.addEventListener("change", () => {
    void onTranscriptLangChange();
  });
  // Opens in a tab of its own — a brief run outlives this page too, and the
  // composer needs the room. Click-driven, deliberately not a `commands` entry.
  document.getElementById("open-brief")?.addEventListener("click", () => {
    openExtensionPage("brief.html");
  });
  document.getElementById("brief-log")?.addEventListener("click", (event) => {
    if (event.target instanceof HTMLButtonElement && event.target.id === "clear-brief-log") {
      void onClearBriefLog();
    }
  });
  document.getElementById("forget-tags")?.addEventListener("click", () => {
    void onForgetTags();
  });
  void refreshConnection();
  void refreshLedgerSummary();
  void refreshSurfaces();
  void refreshBindings();
  document.getElementById("trust-ledger-open")?.addEventListener("click", () => {
    openExtensionPage("ledger.html");
  });
  // The metrics page reads the same bindings this block manages; it opens in a
  // tab of its own like Activity and Briefs.
  document.getElementById("open-dora")?.addEventListener("click", () => {
    openExtensionPage("dora.html");
  });
  void refreshShortcuts();
  for (const setting of CHECKBOX_SETTINGS) {
    void setting.refresh();
  }
  void refreshTranscriptLang();
  void refreshBriefLog();
});
