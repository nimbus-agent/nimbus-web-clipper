/** What the palette learns about the page: an open panel on it, and what resolve offers. */

import { headerFrom, laneInputsFrom, withPick } from "../../panel/header-state.ts";
import { laneContextFrom, resourceStateFrom, termStateFrom } from "../../panel/lane-input.ts";
import {
  PANEL_HOST_ID,
  PANEL_STATE_HOOK,
  type PanelHostState,
  samePage,
} from "../../shared/panel-host.ts";
import { sameItem } from "../../shared/recognise/index.ts";
import { AGENT_LANES, LANE_RULES, type Recognition } from "../../shared/types.ts";
import type { PaletteInput } from "../palette-view.ts";

interface OpenPanel {
  /** A panel is mounted (ours: only our own host carries the state hook). */
  readonly present: boolean;
  /** Its pick, only when it is pinned to THIS item (docs/architecture/command-palette.md, "Reading an open panel"). */
  readonly chosenId: string | null;
}

/**
 * Is the open panel about the item this palette opened on? The panel's own
 * stale-pin rule (`applyIntent` in intent-router.ts; docs/architecture/command-palette.md, "The intent hook"), so the palette's
 * lanes match what the panel would run: the same URL with the fragment
 * dropped, or failing that the same recognised item — a PR's Files changed tab
 * is a different URL and the same PR. A panel whose resolve has not landed
 * has no recognition to compare, so only the URL can say yes.
 */
function panelOnThisItem(state: PanelHostState, recognition: Recognition): boolean {
  if (samePage(state.pinnedUrl, window.location.href)) {
    return true;
  }
  return state.pinnedRecognition !== null && sameItem(state.pinnedRecognition, recognition);
}

/** Read once at mount: it decides placement and the pick folded into the header.
 *  Anything that opens or closes the panel later moves focus, which closes us. */
export function readOpenPanel(recognition: Recognition): OpenPanel {
  // Every match, not getElementById's first: a decoy the page planted under the
  // id ahead of the real panel must not hide it.
  const hook = [...document.querySelectorAll(`#${PANEL_HOST_ID}`)]
    .map((host) => (host as HTMLElement & { [PANEL_STATE_HOOK]?: unknown })[PANEL_STATE_HOOK])
    .find((h) => typeof h === "function");
  if (typeof hook !== "function") {
    return { present: false, chosenId: null };
  }
  const state = (hook as () => PanelHostState)();
  return {
    present: true,
    chosenId: panelOnThisItem(state, recognition) ? state.chosenId : null,
  };
}

/**
 * Every summoned-input lane: the palette is where the user summons one, so it
 * offers each on every page — whenever the roster names it (`lanesFor` fails
 * closed on the rest).
 */
const SUMMONABLE = AGENT_LANES.filter((lane) => LANE_RULES[lane].input === "summoned");

/** The resolve answer → the same header and lane context the panel derives
 *  (load-header.ts `loadHeader`), with the open panel's pick folded in. An
 *  unreadable answer is still `done`: `headerFrom` turns it into an error
 *  header, whose sentence becomes the status row. */
export function resolvedFrom(
  res: unknown,
  chosenId: string | null,
  selectionText: string,
): PaletteInput["resolved"] {
  const header = withPick(headerFrom(res, Date.now(), false), chosenId);
  const inputs = laneInputsFrom(res);
  const ctx = laneContextFrom({
    shown: header,
    recognition: inputs?.recognition ?? null,
    file: inputs?.file ?? null,
    offered: inputs?.offered ?? null,
    term: termStateFrom(selectionText === "" ? null : selectionText),
    summoned: SUMMONABLE,
    // The palette is a gesture surface: a selection here may be what the user wants
    // to ask "still used?" about. The row only offers; nothing is sent until chosen.
    resource: resourceStateFrom(selectionText.trim() === "" ? null : selectionText),
  });
  return { kind: "done", ctx, header };
}
