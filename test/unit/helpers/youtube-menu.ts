// test/unit/helpers/youtube-menu.ts
// A fake of YouTube's transcript language menu, built from YT_SELECTORS' guess:
// a trigger that toggles the menu open, items that are laid out only while it
// is open, and an item click that closes it, shows its label as selected and,
// after a delay, rewrites the panel's segments into that entry's texts. Every
// open or close re-renders the items, and a click on a detached (stale) item
// does nothing but log `stale:<entry>`.

import { YT_SELECTORS } from "../../../src/capture/youtube-transcript.ts";

export interface MenuInit {
  /** The entries' raw labels, in menu order. */
  entries: string[];
  /** The raw label shown as selected ("" reads as unreadable). */
  selected: string;
  /** The segment texts each entry renders, by raw label; an entry missing here renders nothing. */
  texts: Readonly<Record<string, string[]>>;
  /**
   * How a choice reaches the segments: new elements ("replace", the default),
   * the same elements rewritten at once ("inplace"), or rewritten one by one
   * 100 ms apart ("stagger").
   */
  swap?: "replace" | "inplace" | "stagger";
  /** Delay before the segments change, in ms. Default 100. */
  delay?: number;
  /** The items are in the DOM only while the menu is open. */
  lazy?: boolean;
  /** The trigger carries `aria-expanded`. */
  aria?: boolean;
  /** The menu is open before the capture. */
  open?: boolean;
  /**
   * Each item wraps its label in nested markup with inner whitespace (a
   * newline and indent between words), unlike the selected label's text.
   */
  nested?: boolean;
  /** One entry whose click misbehaves. */
  broken?: { entry: string; how: "ignore" | "label-only" | "throw" | "throw-after-select" };
}

export interface FakeMenu {
  selected(): string;
  isOpen(): boolean;
}

function size(el: Element, open: boolean): void {
  el.getBoundingClientRect = () => ({ width: open ? 120 : 0, height: open ? 24 : 0 }) as DOMRect;
}

function rewrite(
  panel: Element,
  next: readonly string[],
  init: MenuInit,
  render: (texts: string[]) => string,
): void {
  const list = panel.querySelector("#segments");
  if (list === null) return;
  const swap = init.swap ?? "replace";
  if (swap === "replace") {
    list.innerHTML = render([...next]);
    return;
  }
  const els = Array.from(list.querySelectorAll(YT_SELECTORS.segmentText));
  // Segments beyond the new list go last, so a stagger never shrinks the panel early.
  const dropExtra = (): void => {
    for (const extra of els.slice(next.length)) extra.remove();
  };
  if (swap === "stagger") setTimeout(dropExtra, next.length * 100);
  next.forEach((text, i) => {
    const apply = (): void => {
      const el = els[i];
      if (el === undefined) list.insertAdjacentHTML("beforeend", render([text]));
      else el.textContent = text;
    };
    if (swap === "stagger") setTimeout(apply, i * 100);
    else apply();
  });
  if (swap === "inplace") dropExtra();
}

function itemHtml(entry: string, nested: boolean): string {
  if (!nested) return `<tp-yt-paper-item>\n  ${entry}\n</tp-yt-paper-item>`;
  const words = entry.split(" ").join("\n        ");
  return `<tp-yt-paper-item>\n  <div class="item">\n    <yt-formatted-string>\n        ${words}\n    </yt-formatted-string>\n  </div>\n</tp-yt-paper-item>`;
}

export function installLanguageMenu(
  panel: Element,
  init: MenuInit,
  log: string[],
  render: (texts: string[]) => string,
): FakeMenu {
  const footer = document.createElement("ytd-transcript-footer-renderer");
  footer.innerHTML = `<yt-sort-filter-sub-menu-renderer><tp-yt-paper-button><div id="label-text"></div></tp-yt-paper-button><tp-yt-paper-listbox></tp-yt-paper-listbox></yt-sort-filter-sub-menu-renderer>`;
  panel.append(footer);
  const trigger = footer.querySelector("tp-yt-paper-button") as HTMLElement;
  const label = footer.querySelector("#label-text") as HTMLElement;
  const listbox = footer.querySelector("tp-yt-paper-listbox") as HTMLElement;
  label.textContent = init.selected;
  let open = false;

  const choose = (entry: string): void => {
    log.push(`choose:${entry}`);
    const how = init.broken?.entry === entry ? init.broken.how : undefined;
    if (how === "ignore") return;
    if (how === "throw") throw new Error("boom");
    label.textContent = entry;
    if (how === "throw-after-select") throw new Error("boom");
    setOpen(false);
    const next = init.texts[entry];
    if (how === "label-only" || next === undefined) return;
    setTimeout(() => rewrite(panel, next, init, render), init.delay ?? 100);
  };

  const build = (): void => {
    listbox.innerHTML = init.entries.map((e) => itemHtml(e, init.nested === true)).join("");
    listbox.querySelectorAll("tp-yt-paper-item").forEach((item, i) => {
      size(item, open);
      const entry = init.entries[i] ?? "";
      (item as HTMLElement).click = () => {
        if (item.isConnected) choose(entry);
        else log.push(`stale:${entry}`);
      };
    });
  };

  function setOpen(next: boolean): void {
    open = next;
    if (init.aria === true) trigger.setAttribute("aria-expanded", String(open));
    if (init.lazy === true && !open) listbox.innerHTML = "";
    else build();
  }

  trigger.addEventListener("click", () => {
    log.push("menu");
    setOpen(!open);
  });
  setOpen(init.open === true);
  return { selected: () => label.textContent ?? "", isOpen: () => open };
}
