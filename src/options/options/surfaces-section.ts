/** The sites stage: the recognised surfaces, their page access and the ambient cue. */

import { getAmbientHosts, setAmbientHost } from "../../background/ambient-prefs.ts";
import { getOrigins, setOrigins } from "../../background/origin-store.ts";
import { hasOrigin, removeOrigin, requestOrigin } from "../../browser/permissions.ts";
import {
  hostPermissionPattern,
  isProduct,
  parseConfiguredOrigin,
  removeConfiguredOrigin,
  upsertOrigin,
} from "../../shared/origins.ts";
import { BUILT_IN_ORIGINS, BUILT_IN_SURFACES } from "../../shared/recognise/index.ts";
import { RULE_BY_PRODUCT, SELF_HOSTABLE_PRODUCTS } from "../../shared/recognise/registry.ts";
import type { ConfiguredOrigin, Product } from "../../shared/types.ts";
import { renderSurfaceList, type SurfaceRow, sharedHostNote } from "../surfaces-view.ts";

function setSurfaceStatus(text: string): void {
  const el = document.getElementById("surface-status");
  if (el !== null) {
    el.textContent = text;
  }
}

/**
 * Waits for a write, and says `refusal` when the browser did not store it. The handlers below are
 * `void`-called, so a rejection would go unseen and the page would look as if the change was made.
 */
async function saved(write: Promise<void>, refusal: string): Promise<boolean> {
  try {
    await write;
    return true;
  } catch {
    setSurfaceStatus(refusal);
    return false;
  }
}

/**
 * Serialize read-modify-write cycles on the origin list.
 *
 * Every mutation below is `getOrigins()` → transform → `setOrigins()`, and the
 * store only writes the whole list. Two handlers that interleave (a fast
 * double-click, or Remove while Add is still awaiting storage) would both read
 * the pre-change list and the second write would silently drop the first one's
 * edit. Chaining them onto one promise makes each cycle see the previous one's
 * result — the same lost-update guard clip-queue-store.ts applies to the queue.
 */
let originWrites: Promise<void> = Promise.resolve();

function mutateOrigins(transform: (list: ConfiguredOrigin[]) => ConfiguredOrigin[]): Promise<void> {
  originWrites = originWrites
    .catch(() => undefined)
    .then(async () => {
      await setOrigins(transform(await getOrigins()));
    });
  return originWrites;
}

/** Serialise prefs writes for the same reason origin writes are serialised: two
 *  toggles flipped in quick succession both read the pre-change list, and the
 *  second write would silently drop the first one's edit. Both the toggle
 *  handler and the revoke path fall through here — `setAmbientHost` does no
 *  serialisation of its own, so a second call site bypassing this chain would
 *  reopen the same lost-update window this chain exists to close. */
let ambientWrites: Promise<void> = Promise.resolve();

function mutateAmbient(pattern: string, on: boolean): Promise<void> {
  ambientWrites = ambientWrites
    .catch(() => undefined)
    .then(async () => {
      await setAmbientHost(pattern, on);
    });
  return ambientWrites;
}

/**
 * Storage is the source of truth for the user's own entries; the browser is the
 * source of truth for grants; the prefs store is for the ambient toggle.
 *
 * Built-ins come FIRST and are always present. Until this existed there was no
 * row for github.com, gitlab.com, bitbucket.org or Jira Cloud — and since the
 * Grant button lives on a row, there was no way to grant page access to them at
 * all. See the design spec's "The prerequisite this slice discovered".
 *
 * The grant checks run together, not one row at a time: each is an independent,
 * read-only question to the browser's permission set, and `Promise.all` keeps
 * the rows in list order whatever order the answers arrive in.
 */
async function surfaceRows(): Promise<SurfaceRow[]> {
  const ambient = await getAmbientHosts();
  const builtIn = await Promise.all(
    BUILT_IN_SURFACES.map(
      async (surface): Promise<SurfaceRow> => ({
        origin: surface.label,
        product: surface.product,
        granted: await hasOrigin(surface.pattern),
        builtIn: true,
        pattern: surface.pattern,
        ambient: ambient.includes(surface.pattern),
      }),
    ),
  );
  const configured = await Promise.all(
    (await getOrigins()).map(async (entry): Promise<SurfaceRow> => {
      const pattern = hostPermissionPattern(entry.origin);
      return {
        origin: entry.origin,
        product: entry.product,
        granted: pattern !== null && (await hasOrigin(pattern)),
        builtIn: false,
        pattern,
        ambient: pattern !== null && ambient.includes(pattern),
      };
    }),
  );
  return [...builtIn, ...configured];
}

/** textContent, never innerHTML — what it names are user-supplied origins. */
function setTrustHosts(text: string): void {
  const hosts = document.getElementById("trust-hosts");
  if (hosts !== null) {
    hosts.textContent = text;
  }
}

const READ_FAILED = "Couldn't read your sites — please reload this page.";

/** The rows, or null when the browser could not read them. */
async function readSurfaceRows(): Promise<SurfaceRow[] | null> {
  try {
    return await surfaceRows();
  } catch {
    return null;
  }
}

/** Counts the refreshes, so that one can tell whether a newer one has started. */
let newestRefresh = 0;

/**
 * Shows the stored list. Two quick clicks start two refreshes that overlap: only the newest one
 * may change the page, or one that ends late would put an old list back.
 */
export async function refreshSurfaces(): Promise<void> {
  newestRefresh += 1;
  const refresh = newestRefresh;
  const rows = await readSurfaceRows();
  if (refresh !== newestRefresh) {
    return;
  }
  if (rows === null) {
    setSurfaceStatus(READ_FAILED);
    // "no sites yet", the page's first text, would deny access that was granted.
    setTrustHosts("unknown, because your sites couldn't be read");
    return;
  }
  if (document.getElementById("surface-status")?.textContent === READ_FAILED) {
    setSurfaceStatus("");
  }
  const list = document.getElementById("surface-list");
  if (list !== null) {
    list.replaceChildren(renderSurfaceList(document, rows));
  }
  const granted = rows.filter((r) => r.granted).map((r) => r.origin);
  setTrustHosts(granted.length === 0 ? "no sites yet" : granted.join(", "));
}

/**
 * Fill the self-hosted product picker from the registry.
 *
 * The five options used to be hardcoded in `options.html`, guarded by nothing:
 * the options tests write their own `<select>` fixture, so a product added to
 * `PRODUCT_IDS` and forgotten here passed every test and was simply un-addable as a
 * self-hosted origin. Deriving it also keeps a SaaS-only product out, which is not a
 * tidiness point — offering one invites a user to configure an origin that cannot exist.
 */
export function fillProductPicker(): void {
  const el = document.getElementById("surface-product");
  if (!(el instanceof HTMLSelectElement)) {
    return;
  }
  for (const rule of SELF_HOSTABLE_PRODUCTS) {
    const option = document.createElement("option");
    option.value = rule.product;
    option.textContent = rule.name;
    el.append(option);
  }
}

/** The built-in row for a bare site address, when there is one. */
function builtInFor(origin: string): (typeof BUILT_IN_SURFACES)[number] | undefined {
  let url: URL;
  try {
    url = new URL(origin);
  } catch {
    return undefined;
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    return undefined; // a path prefix is the user's own instance, not the built-in site
  }
  // The whole origin, not the host alone: `http://github.com` and `https://github.com:8443` are
  // not the built-in `https://github.com`, and are the user's to add.
  const builtIn = BUILT_IN_ORIGINS.find((o) => new URL(o.origin).origin === url.origin);
  if (builtIn === undefined) {
    return undefined;
  }
  return BUILT_IN_SURFACES.find((s) => s.label === url.hostname && s.product === builtIn.product);
}

/** What adding an entry did: it was new, it was already there, or it changed product. */
export function addedNote(entry: ConfiguredOrigin, before: Product | undefined): string {
  const name = RULE_BY_PRODUCT[entry.product].name;
  if (before === undefined) {
    return `Added ${entry.origin} as ${name}.`;
  }
  if (before === entry.product) {
    return `${entry.origin} is already listed as ${name}.`;
  }
  return `${entry.origin} is now ${name} (it was ${RULE_BY_PRODUCT[before].name}).`;
}

export async function addSurface(): Promise<void> {
  const originEl = document.getElementById("surface-origin");
  const productEl = document.getElementById("surface-product");
  if (!(originEl instanceof HTMLInputElement) || !(productEl instanceof HTMLSelectElement)) {
    return;
  }
  if (!isProduct(productEl.value)) {
    setSurfaceStatus("Pick what this instance is running.");
    return;
  }
  // The picker only ever renders SELF_HOSTABLE_PRODUCTS, so this cannot fire
  // through the UI today — but `isProduct` alone accepts any registered
  // product, including a SaaS-only one like Linear. `selfHostable`'s whole
  // purpose is refusing an origin that cannot exist, and a check that lives
  // only in what the picker renders is not that: enforce it here too, not
  // just at render.
  if (!RULE_BY_PRODUCT[productEl.value].selfHostable) {
    setSurfaceStatus("Pick what this instance is running.");
    return;
  }
  const entry = parseConfiguredOrigin(originEl.value, productEl.value);
  if (entry === null) {
    setSurfaceStatus("Enter the full URL, including https://");
    return;
  }
  const builtIn = builtInFor(entry.origin);
  if (builtIn !== undefined) {
    // Storing it would add a second, hidden entry for a site that already has a row.
    setSurfaceStatus(
      `${builtIn.label} is built in as ${RULE_BY_PRODUCT[builtIn.product].name}. Use its row above.`,
    );
    return;
  }
  // Read inside the queued write, from the list that write changes: read before it, a second Add
  // overlapping the first saw no entry and reported "Added" for an address the first had listed.
  const seen: { before?: Product } = {};
  const write = mutateOrigins((list) => {
    const before = list.find((o) => o.origin === entry.origin)?.product;
    if (before !== undefined) {
      seen.before = before;
    }
    return upsertOrigin(list, entry);
  });
  if (!(await saved(write, "Couldn't save that site — please try again."))) {
    return; // the address stays in the box
  }
  originEl.value = "";
  setSurfaceStatus(addedNote(entry, seen.before));
  await refreshSurfaces();
}

async function removeSurface(origin: string): Promise<void> {
  const write = mutateOrigins((list) => removeConfiguredOrigin(list, origin));
  if (await saved(write, "Couldn't remove that site — please try again.")) {
    setSurfaceStatus("");
  }
}

/** Must be called inside the click handler: `chrome.permissions.request` needs the gesture. */
async function grantAccess(pattern: string): Promise<void> {
  const granted = await requestOrigin(pattern);
  setSurfaceStatus(granted ? "" : "Page access was not granted.");
}

async function revokeAccess(pattern: string, origin: string): Promise<void> {
  // Only claim the sibling entries were affected if the revoke actually
  // happened — otherwise the note would say access was withdrawn from a host
  // that still has it.
  if (!(await removeOrigin(pattern))) {
    setSurfaceStatus("Page access could not be revoked.");
    return;
  }
  // Page access is what the cue runs on, so revoking it turns the cue off
  // rather than leaving a stored "on" that cannot happen. Without this, a
  // later re-grant would silently resurrect a preference the user last saw
  // being withdrawn. Routed through mutateAmbient — same storage key the
  // toggle handler writes, so it must go through the same chain.
  const refusal =
    "Page access was revoked, but the change to “Surface automatically” couldn't be saved.";
  if (!(await saved(mutateAmbient(pattern, false), refusal))) {
    return;
  }
  // When the rows cannot be read, the refresh after every click says so.
  const rows = (await readSurfaceRows()) ?? [];
  setSurfaceStatus(sharedHostNote(rows, origin) ?? "");
}

export async function onSurfaceClick(event: Event): Promise<void> {
  const target = event.target;
  if (!(target instanceof HTMLButtonElement)) {
    return;
  }
  const action = target.dataset["action"];
  const origin = target.dataset["origin"];
  if (action === undefined || origin === undefined) {
    return;
  }
  // A built-in row's `origin` is a display label, not a URL — its pattern comes
  // from the table, not from parsing. Fall back to parsing for the user's own
  // entries, which are always absolute origins.
  const builtIn = BUILT_IN_SURFACES.find((s) => s.label === origin);
  const pattern = builtIn?.pattern ?? hostPermissionPattern(origin);
  if (action === "remove" && builtIn === undefined) {
    await removeSurface(origin);
  } else if (action === "grant" && pattern !== null) {
    await grantAccess(pattern);
  } else if (action === "revoke" && pattern !== null) {
    await revokeAccess(pattern, origin);
  }
  await refreshSurfaces();
}

export async function onAmbientChange(event: Event): Promise<void> {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.dataset["action"] !== "ambient") {
    return;
  }
  const pattern = target.dataset["pattern"] ?? "";
  if (pattern === "") {
    return;
  }
  const write = mutateAmbient(pattern, target.checked);
  if (await saved(write, "Couldn't save that change — please try again.")) {
    setSurfaceStatus("");
  } else {
    await refreshSurfaces(); // the box goes back to what is stored
  }
}
