// The one DOM rule a repaint of open lanes depends on: a <details> that is built
// already open queues a "toggle" nobody clicked.

/**
 * Attaches a lane's `<details>` toggle listener — swallowing exactly the
 * FIRST toggle event the element ever receives if it just repeats the `open`
 * value the element was already created with, and delivering every other one
 * (including a genuine SECOND toggle on the same still-mounted element) to
 * `onToggle`.
 *
 * `renderLane` (panel-view/lane.ts) sets `details.open = lane.expanded` on a
 * FRESH element every repaint. Per the HTML spec — confirmed directly in
 * jsdom, including on a still-detached element, regardless of when a
 * listener is attached relative to it — that queues a "toggle" task exactly
 * like a real click would, EVEN THOUGH nothing was clicked. Left unguarded,
 * every repaint of an already-expanded lane would replay as a fresh "expand"
 * — and if the caller's own state ever reads a value that its own toggle
 * handler treats as "never asked yet" while the lane sits open, each replay
 * would invoke a brand-new action, forever, from one real click. This
 * function holds as an INVARIANT over any repaint of any open lane — a
 * programmatic open that just repeats the element's own starting value is
 * never a user action — independent of whatever the caller's state happens
 * to be at the time.
 *
 * A pure DOM-level invariant, deliberately kept free of `AgentLane`/
 * `LaneState`/panel closure state so it is testable one level down from the
 * full panel: build an element with a starting `open` value, attach, and
 * assert whether `onToggle` fires — no panel state, message scripting, or
 * poll required. See its own tests in panel-in-page/agent-polling.test.ts.
 */
export function attachLaneToggle(el: HTMLDetailsElement, onToggle: (open: boolean) => void): void {
  let startedOpen: boolean | null = el.open;
  el.addEventListener("toggle", () => {
    const open = el.open;
    if (startedOpen !== null) {
      const synthetic = open === startedOpen;
      startedOpen = null;
      if (synthetic) {
        return;
      }
    }
    onToggle(open);
  });
}
