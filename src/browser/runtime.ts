import type { ExtensionRequest } from "../shared/messages.ts";

export async function sendMessage(req: ExtensionRequest): Promise<unknown> {
  return chrome.runtime.sendMessage(req);
}

/**
 * What the browser says about who sent a message. `tabId` is the sender's tab,
 * when it has one. `isExtensionPage` is whether the sender is one of the
 * extension's OWN pages — from the sender's URL, because a tab id cannot tell:
 * Options opens in a tab (`open_in_tab: true`), so its messages carry a tab id
 * just as a content script's do. `frameId` is the sender's frame in that tab —
 * `0` is the top frame; omitted when the browser reports none.
 */
export interface MessageSender {
  readonly tabId?: number;
  readonly frameId?: number;
  readonly isExtensionPage: boolean;
}

export function addMessageListener(
  fn: (message: unknown, respond: (response: unknown) => void, sender: MessageSender) => boolean,
): void {
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const isExtensionPage = sender.url?.startsWith(chrome.runtime.getURL("")) === true;
    return fn(message, sendResponse, {
      ...(sender.tab?.id === undefined ? {} : { tabId: sender.tab.id }),
      ...(sender.frameId === undefined ? {} : { frameId: sender.frameId }),
      isExtensionPage,
    });
  });
}

/**
 * Listen for a broadcast the worker sends unprompted — not a reply to a
 * `sendMessage` call. Page-shaped, unlike `addMessageListener` above: no
 * `respond` callback and no return value, because a page listening for a
 * broadcast needs neither the async-response protocol nor a sender tab id.
 */
export function addBroadcastListener(fn: (message: unknown) => void): void {
  chrome.runtime.onMessage.addListener((message) => {
    fn(message);
  });
}

export function addInstalledListener(fn: () => void): void {
  chrome.runtime.onInstalled.addListener(() => fn());
}

/**
 * Is this the Firefox build?
 *
 * Derived from the extension's own URL scheme (`moz-extension:` vs
 * `chrome-extension:`), NOT from the user agent — the UA is spoofable and says
 * nothing about which package is running. Needed because the two browsers put
 * their keyboard-shortcut settings in different places and neither can be
 * reached by a link (see shortcuts-view.ts).
 */
export function isFirefoxRuntime(): boolean {
  try {
    return chrome.runtime.getURL("").startsWith("moz-extension:");
  } catch {
    return false;
  }
}
