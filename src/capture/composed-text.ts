// src/capture/composed-text.ts
// A page's visible text as it is RENDERED: open shadow roots included, light
// children placed where their slots put them, and nothing a slot does not
// render, and same-origin frames' text where the frame sits. `innerText` follows
// DOM children, so below a shadow host it misses the shadow content and reads
// unassigned light children, and it never enters a frame; this reads those parts
// piece by piece and leaves every other subtree to `innerText`. See
// docs/architecture/hard-pages.md § Hard pages.
import {
  composedChildrenOf,
  type FrameBudget,
  frameContentOf,
  isFrameElement,
  newFrameBudget,
} from "./composed-tree.ts";
import {
  innerTextOf,
  isElementNode,
  isHTMLElement,
  isOwnHost,
  isRendered,
  isSlot,
  isTextNode,
  localNameOf,
  openShadowRoot,
  styleOf,
  textContentOf,
} from "./dom-read.ts";

/** Never visible text, whatever they hold (`noframes`: a frameset's fallback content). */
const SKIPPED = new Set(["script", "style", "template", "noscript", "noframes"]);

/** Displays that do not start a line: their piece is joined as is. */
const INLINE_LEVEL = new Set([
  "inline",
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
  "contents",
  "ruby",
]);

/** `white-space` values that keep a text node's newlines and runs of spaces. */
const PRE_LIKE = new Set(["pre", "pre-wrap", "pre-line", "break-spaces"]);

function isSkipped(el: Element): boolean {
  return SKIPPED.has(localNameOf(el));
}

/**
 * The joints under (and including) `start`: a shadow host, a slot, an own host,
 * a readable frame, or an element with a joint among its composed children —
 * where `innerText` stops being the rendered text. Found in one bottom-up pass
 * (pre-order, then read backwards, so every element's composed children are
 * decided before it); an own host is a joint and is not descended, nor is a
 * skipped element. The frames entered are recorded in `budget`: pass the same
 * one to `composedRawText` so both see the same frames.
 */
export function findJoints(
  start: Element,
  budget: FrameBudget = newFrameBudget(),
): ReadonlySet<Element> {
  const order: Element[] = [];
  const children: (readonly Element[])[] = [];
  const stack: Element[] = [start];
  for (let el = stack.pop(); el !== undefined; el = stack.pop()) {
    const kids =
      isOwnHost(el) || isSkipped(el) ? [] : composedChildrenOf(el, budget).filter(isElementNode);
    order.push(el);
    children.push(kids);
    for (let i = kids.length - 1; i >= 0; i--) {
      const kid = kids[i];
      if (kid !== undefined) stack.push(kid);
    }
  }
  const joints = new Set<Element>();
  for (let i = order.length - 1; i >= 0; i--) {
    const el = order[i];
    if (el === undefined) continue;
    const kids = children[i] ?? [];
    // Cheapest first: set lookups, then one attribute, then the DOM reads.
    const isJoint =
      kids.some((kid) => joints.has(kid)) ||
      isOwnHost(el) ||
      openShadowRoot(el) !== null ||
      isSlot(el) ||
      // A readable frame (re-entering one already in the budget is free).
      (isFrameElement(el) && frameContentOf(el, budget) !== null);
    if (isJoint) joints.add(el);
  }
  return joints;
}

/** What a container's text nodes need to know about it. */
interface TextContext {
  /** Its `white-space` keeps newlines and runs of spaces. */
  readonly keepSpace: boolean;
  /** Its computed `visibility` is `visible`: its own text nodes render. */
  readonly visible: boolean;
}

/** One step of the assembly: a node to read, or a container to close. */
type Step =
  | { readonly kind: "node"; readonly node: Node; readonly parent: TextContext }
  | { readonly kind: "close"; readonly at: number; readonly block: boolean };

/** One assembly's state: the joints, the frame budget, the pieces so far and the steps to go. */
interface Walk {
  readonly joints: ReadonlySet<Element>;
  readonly budget: FrameBudget;
  readonly out: string[];
  readonly steps: Step[];
}

/**
 * Has no box of its own, so `checkVisibility()` is `false` while what it places
 * renders (a slot, a `display: contents` element): only `display: none` hides it.
 */
function isBoxless(el: Element, display: string | undefined): boolean {
  return display === "contents" || isSlot(el);
}

function isBlock(display: string | undefined): boolean {
  return display === undefined || !INLINE_LEVEL.has(display);
}

/** A text node's data, each run of ASCII whitespace one space unless its container keeps it. */
function textPiece(text: Text, parent: TextContext): string {
  if (!parent.visible) return "";
  return parent.keepSpace ? text.data : text.data.replace(/[\t\n\f\r ]+/g, " ");
}

/** A leaf element's text: not a joint, not boxless, already known rendered. */
function leafText(el: Element): string {
  if (localNameOf(el) === "br") {
    return "\n";
  }
  if (isHTMLElement(el)) {
    const text = innerTextOf(el);
    return typeof text === "string" ? text : "";
  }
  return textContentOf(el).replace(/\s+/g, " ");
}

function handleCloseStep(step: Extract<Step, { kind: "close" }>, out: string[]): void {
  // A container's placeholder becomes its leading separator only when
  // something non-empty followed it.
  if (step.block && out.length > step.at + 1) {
    out[step.at] = "\n";
    out.push("\n");
  }
}

function pushContainerSteps(
  node: Element,
  style: CSSStyleDeclaration | null,
  display: string | undefined,
  walk: Walk,
): void {
  const { out, steps } = walk;
  const context: TextContext = {
    keepSpace: style !== null && PRE_LIKE.has(style.whiteSpace),
    visible: style === null || style.visibility === "visible",
  };
  out.push("");
  // A frame's text is set off by newlines whatever its display.
  steps.push({
    kind: "close",
    at: out.length - 1,
    block: isBlock(display) || isFrameElement(node),
  });
  const children = composedChildrenOf(node, walk.budget);
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i];
    if (child !== undefined) steps.push({ kind: "node", node: child, parent: context });
  }
}

function processElementNode(node: Element, walk: Walk): void {
  const { joints, out } = walk;
  const style = styleOf(node);
  const display = style?.display;
  if (display === "none") {
    return;
  }
  if (joints.has(node) || display === "contents") {
    if (!isBoxless(node, display) && !isRendered(node)) {
      return;
    }
    pushContainerSteps(node, style, display, walk);
    return;
  }
  if (!isRendered(node)) {
    return;
  }
  const text = leafText(node);
  if (text === "") return;
  out.push(text === "\n" || !isBlock(display) ? text : `\n${text}\n`);
}

function processNodeStep(step: Extract<Step, { kind: "node" }>, walk: Walk): void {
  const { node, parent } = step;
  if (isTextNode(node)) {
    const text = textPiece(node, parent);
    if (text !== "") walk.out.push(text);
    return;
  }
  if (!isElementNode(node) || isOwnHost(node) || isSkipped(node)) {
    return;
  }
  processElementNode(node, walk);
}

/**
 * The rendered text under `start`, a joint, assembled piece by piece: raw, not
 * yet normalised or capped. The caller decides whether `start` is rendered.
 *
 * - A joint, or any `display: contents` element, is a container: it contributes
 *   its composed children's pieces in order. A slot or a `display: contents`
 *   element has no box, so only `display: none` drops it; any other container
 *   must be rendered (`isRendered`: `checkVisibility` when the browser has it,
 *   so a closed `<details>` or a `content-visibility: hidden` subtree drops out).
 * - Any other element is a leaf: its `innerText` when rendered (an `svg` /
 *   `math`, its text content, whitespace collapsed; a `<br>`, a line break).
 * - A text node among a container's children: its data, whitespace collapsed
 *   unless the container's `white-space` keeps it, and nothing when the
 *   container's `visibility` is not `visible`.
 * - A readable frame is a container whose one child is its frame content.
 * - `script`, `style`, `template`, `noscript`, `noframes` and own hosts: nothing.
 *
 * A piece that is not empty and not inline-level, or a frame's, is set off by a
 * newline before and after. Iterative, with an explicit stack: a page can nest
 * deeper than the call stack. `budget` should be the one `findJoints` filled.
 */
export function composedRawText(
  start: Element,
  joints: ReadonlySet<Element>,
  budget: FrameBudget = newFrameBudget(),
): string {
  const root: TextContext = { keepSpace: false, visible: true };
  const walk: Walk = {
    joints,
    budget,
    out: [],
    steps: [{ kind: "node", node: start, parent: root }],
  };
  for (let step = walk.steps.pop(); step !== undefined; step = walk.steps.pop()) {
    if (step.kind === "close") {
      handleCloseStep(step, walk.out);
    } else {
      processNodeStep(step, walk);
    }
  }
  return walk.out.join("");
}
