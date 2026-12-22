import { getAmbientHosts, setAmbientHost } from "../background/ambient-prefs.ts";
import {
  isIncidentsHintDismissed,
  setIncidentsHintDismissed,
} from "../background/incidents-hint-pref.ts";
import { isIndexSearchEnabled, setIndexSearchEnabled } from "../background/index-pref.ts";
import { getOrigins, setOrigins } from "../background/origin-store.ts";
import {
  isPrereviewHintDismissed,
  setPrereviewHintDismissed,
} from "../background/prereview-pref.ts";
import { isPreviewEnabled, setPreviewEnabled } from "../background/preview-pref.ts";
import { getAllCommands } from "../browser/commands.ts";
import { hasOrigin, removeOrigin, requestOrigin } from "../browser/permissions.ts";
import { isFirefoxRuntime, sendMessage } from "../browser/runtime.ts";
import { storageGet, storageSet } from "../browser/storage.ts";
import { openExtensionPage } from "../browser/tabs.ts";
import { isBriefLogEntry } from "../shared/brief-log.ts";
import { countActions } from "../shared/egress.ts";
import {
  type BindingCheckStatus,
  type DiscoverResponse,
  type EgressWindowResponse,
  isConnectionResponse,
  isEgressWindowSuccess,
  isServiceBindingsCheckResponse,
  isServiceBindingsListResponse,
  isServiceBindResponse,
  isTagHistoryClearResponse,
  type PairResponse,
} from "../shared/messages.ts";
import {
  hostPermissionPattern,
  isProduct,
  parseConfiguredOrigin,
  removeConfiguredOrigin,
  upsertOrigin,
} from "../shared/origins.ts";
import { BUILT_IN_SURFACES } from "../shared/recognise/index.ts";
import { RULE_BY_PRODUCT, SELF_HOSTABLE_PRODUCTS } from "../shared/recognise/registry.ts";
import { bindingKey, type ServiceBinding } from "../shared/services.ts";
import {
  readTranscriptLangPref,
  TRANSCRIPT_LANG_KEY,
  type TranscriptLangPref,
} from "../shared/transcript-lang.ts";
import type { ConfiguredOrigin } from "../shared/types.ts";
import { renderBindingsError, renderBindingsTable } from "./bindings-view.ts";
import { renderBriefLog } from "./brief-log-view.ts";
import { renderLedgerSummary } from "./ledger-summary-view.ts";
import { applyStages, healthLine, stagesFrom } from "./setup-view.ts";
import { renderShortcuts, shortcutRows, shortcutsHint } from "./shortcuts-view.ts";
import { renderSurfaceList, type SurfaceRow, sharedHostNote } from "./surfaces-view.ts";
import { transcriptLangChoices } from "./transcript-lang-view.ts";

const PAIR_MESSAGES: Record<string, string> = {
  bad_origin: "Enter a 127.0.0.1 / localhost URL.",
  pairing_failed: "Code wrong or expired — run `nimbus clip pair` again.",
  unreachable: "Can't reach Nimbus — is the gateway running?",
  server_error: "Nimbus had an error during pairing.",
};

function isPairResponse(v: unknown): v is PairResponse {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "pair";
}

function setStatus(text: string): void {
  const el = document.getElementById("pairing-status");
  if (el !== null) {
    el.textContent = text;
  }
}

let unpairArmed = false;

function disarmUnpair(): void {
  unpairArmed = false;
  const unpair = document.getElementById("unpair");
  const cancel = document.getElementById("unpair-cancel");
  if (unpair instanceof HTMLButtonElement) {
    unpair.textContent = "Unpair this browser";
  }
  if (cancel instanceof HTMLElement) {
    cancel.hidden = true;
  }
}

function renderConnection(res: unknown): void {
  if (!isConnectionResponse(res)) {
    return;
  }
  applyStages(document, stagesFrom(res));
  const health = document.getElementById("health-line");
  if (health !== null) {
    health.textContent = healthLine(res, Date.now());
  }
  const status = document.getElementById("connection-status");
  if (status !== null) {
    // Stage 2's detail line stays as it was; healthLine above carries the state.
    status.textContent = res.paired ? `Paired as "${res.label}".` : "";
  }
  if (!res.paired) {
    disarmUnpair();
  }
  const trustOrigin = document.getElementById("trust-origin");
  if (trustOrigin !== null) {
    trustOrigin.textContent = res.paired ? res.origin : "your local gateway (not paired yet)";
  }
}

/**
 * The trust panel's second half. Read-only, and it never claims verification —
 * that is an explicit action, and its result belongs on the Activity page.
 *
 * `oursCount` comes from the partition the worker computed with the stored
 * device label, so this line and the page cannot disagree about what is ours.
 */
async function refreshLedgerSummary(): Promise<void> {
  const host = document.getElementById("trust-ledger");
  if (host === null) {
    return;
  }
  let res: EgressWindowResponse | undefined;
  try {
    res = (await sendMessage({ kind: "egress-window" })) as EgressWindowResponse | undefined;
  } catch {
    // The message channel rejected (service worker asleep or erroring). Same
    // posture as `refreshConnection`: report, never throw. An unguarded await
    // here surfaces as an unhandled rejection that fails the whole test run,
    // and in the browser would abandon the rest of the panel's render.
    renderLedgerSummary(host, { state: "error", reason: "unreachable" });
    return;
  }
  if (res !== undefined && isEgressWindowSuccess(res)) {
    const { ours } = res.partition;
    renderLedgerSummary(host, {
      state: "loaded",
      // Actions, not rows: outcome markers were split out upstream of here, and
      // `countActions` drops the other bookkeeping markers (boot, prune,
      // degraded), so this counts what the gateway DID rather than what it wrote.
      actionsShown: countActions(res.partition),
      oursCount: ours.length,
      rowsTruncated: res.rowsTruncated,
    });
    return;
  }
  // A null, a stale reply, or a response for a different request must not be read
  // as a window — `typeof res === "object"` does NOT reject null, which is how a
  // null reply used to reach `res.kind` and throw.
  const failure =
    res !== undefined &&
    typeof res === "object" &&
    res !== null &&
    (res as { kind?: unknown }).kind === "egress-window"
      ? (res as Extract<EgressWindowResponse, { ok: false }>)
      : null;
  if (failure !== null && failure.ok === false) {
    renderLedgerSummary(
      host,
      failure.scopeGap === undefined
        ? { state: "error", reason: failure.reason }
        : { state: "error", reason: failure.reason, scopeGap: failure.scopeGap },
    );
    return;
  }
  // `ok: true` that failed the guard above is malformed — reported, never read.
  renderLedgerSummary(host, { state: "error", reason: "server_error" });
}

async function refreshConnection(): Promise<void> {
  try {
    renderConnection(await sendMessage({ kind: "connection-status" }));
  } catch {
    // The message channel rejected (service worker asleep or erroring) —
    // leave the shipped HTML defaults in place (stages 2 and 3 locked) rather
    // than throwing away the render. Without this, a silent failure here
    // would leave every stage rendering fully active — including Unpair and
    // page-access controls — on a profile the extension never confirmed was
    // paired.
  }
}

async function refreshShortcuts(): Promise<void> {
  const list = document.getElementById("shortcut-list");
  const hint = document.getElementById("shortcut-hint");
  if (list === null || hint === null) {
    return;
  }
  // Read directly from the browser seam, not through the service worker: Options
  // is an extension page with its own access to chrome.commands, so a message
  // round-trip would add a failure mode without adding information.
  //
  // The try/catch is REQUIRED, not decoration. This is called as
  // `void refreshShortcuts()`, which attaches no rejection handler — a rejecting
  // `getAllCommands` would surface as an unhandled rejection and fail the Vitest
  // run. Same rule `refreshConnection` above already follows.
  try {
    list.replaceChildren(renderShortcuts(document, shortcutRows(await getAllCommands())));
  } catch {
    // An empty list, not a half-rendered one. The hint below still renders, so a
    // user who cannot see their bindings is at least told where to go and set them.
    list.replaceChildren();
  }
  // Outside the try on purpose: isFirefoxRuntime has its own catch and cannot
  // throw, and the hint is the more useful half when the binding read failed.
  hint.textContent = shortcutsHint(isFirefoxRuntime());
}

async function pair(): Promise<void> {
  const originEl = document.getElementById("origin");
  const codeEl = document.getElementById("code");
  if (!(originEl instanceof HTMLInputElement) || !(codeEl instanceof HTMLInputElement)) {
    return;
  }
  const origin = originEl.value.trim();
  const code = codeEl.value.trim();
  if (origin === "" || code === "") {
    setStatus("Enter both the gateway URL and the pairing code.");
    return;
  }
  setStatus("Pairing…");
  try {
    const res = await sendMessage({ kind: "pair", origin, code });
    if (!isPairResponse(res)) {
      setStatus("Unexpected response.");
      return;
    }
    if (res.ok) {
      codeEl.value = "";
      setStatus("");
      await refreshConnection();
    } else {
      setStatus(PAIR_MESSAGES[res.reason] ?? "Pairing failed.");
    }
  } catch {
    // The message channel rejected — recover the status rather than sticking on "Pairing…".
    setStatus("Couldn't reach the extension — please try again.");
  }
}

function isDiscoverResponse(v: unknown): v is DiscoverResponse {
  return typeof v === "object" && v !== null && (v as { kind?: unknown }).kind === "discover";
}

function setDiscoverStatus(text: string): void {
  const el = document.getElementById("discover-status");
  if (el !== null) {
    el.textContent = text;
  }
}

async function discover(): Promise<void> {
  const originEl = document.getElementById("origin");
  if (!(originEl instanceof HTMLInputElement)) {
    return;
  }
  setDiscoverStatus("Looking…");
  try {
    const res = await sendMessage({ kind: "discover" });
    if (!isDiscoverResponse(res)) {
      setDiscoverStatus("Unexpected response.");
      return;
    }
    if (res.origin === null) {
      setDiscoverStatus("No gateway found. Start Nimbus, or enter its URL below.");
      return;
    }
    originEl.value = res.origin;
    setDiscoverStatus(`Found Nimbus at ${res.origin}.`);
  } catch {
    setDiscoverStatus("Couldn't reach the extension — please try again.");
  }
}

async function onUnpairClick(): Promise<void> {
  const unpair = document.getElementById("unpair");
  const cancel = document.getElementById("unpair-cancel");
  if (!unpairArmed) {
    unpairArmed = true;
    if (unpair instanceof HTMLButtonElement) {
      unpair.textContent = "Click again to confirm unpair";
    }
    if (cancel instanceof HTMLElement) {
      cancel.hidden = false;
    }
    return;
  }
  // Confirmed. Show an in-flight state and disable the buttons; do NOT pre-disarm
  // (resetting the button text first would briefly flash the normal paired panel
  // before the section is hidden). renderConnection performs the final transition —
  // its not-paired branch calls disarmUnpair() to reset the button text + cancel.
  if (unpair instanceof HTMLButtonElement) {
    unpair.textContent = "Unpairing…";
    unpair.disabled = true;
  }
  if (cancel instanceof HTMLButtonElement) {
    cancel.disabled = true;
  }
  try {
    renderConnection(await sendMessage({ kind: "unpair" }));
  } catch {
    // The message channel itself rejected (e.g. the SW didn't respond) — the unpair
    // didn't happen, so reset the button and leave the paired panel as-is rather than
    // sticking on a disabled "Unpairing…".
    disarmUnpair();
  } finally {
    if (unpair instanceof HTMLButtonElement) {
      unpair.disabled = false;
    }
    if (cancel instanceof HTMLButtonElement) {
      cancel.disabled = false;
    }
  }
}

function setSurfaceStatus(text: string): void {
  const el = document.getElementById("surface-status");
  if (el !== null) {
    el.textContent = text;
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

async function refreshSurfaces(): Promise<void> {
  const rows = await surfaceRows();
  const list = document.getElementById("surface-list");
  if (list !== null) {
    list.replaceChildren(renderSurfaceList(document, rows));
  }
  const hosts = document.getElementById("trust-hosts");
  if (hosts !== null) {
    const granted = rows.filter((r) => r.granted).map((r) => r.origin);
    // textContent, never innerHTML — these strings are user-supplied origins.
    hosts.textContent = granted.length === 0 ? "no sites yet" : granted.join(", ");
  }
}

/**
 * Fill the self-hosted product picker from the registry.
 *
 * The five options used to be hardcoded in `options.html`, guarded by nothing:
 * `options.test.ts` writes its own `<select>` fixture, so a product added to
 * `PRODUCT_IDS` and forgotten here passed every test and was simply un-addable as a
 * self-hosted origin. Deriving it also keeps a SaaS-only product out, which is not a
 * tidiness point — offering one invites a user to configure an origin that cannot exist.
 */
function fillProductPicker(): void {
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

async function addSurface(): Promise<void> {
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
  await mutateOrigins((list) => upsertOrigin(list, entry));
  originEl.value = "";
  setSurfaceStatus("");
  await refreshSurfaces();
}

async function onSurfaceClick(event: Event): Promise<void> {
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
    await mutateOrigins((list) => removeConfiguredOrigin(list, origin));
    setSurfaceStatus("");
  } else if (action === "grant" && pattern !== null) {
    // Must run inside this click handler — chrome.permissions.request needs the gesture.
    const granted = await requestOrigin(pattern);
    setSurfaceStatus(granted ? "" : "Page access was not granted.");
  } else if (action === "revoke" && pattern !== null) {
    // Only claim the sibling entries were affected if the revoke actually
    // happened — otherwise the note would say access was withdrawn from a host
    // that still has it.
    if (await removeOrigin(pattern)) {
      // Page access is what the cue runs on, so revoking it turns the cue off
      // rather than leaving a stored "on" that cannot happen. Without this, a
      // later re-grant would silently resurrect a preference the user last saw
      // being withdrawn. Routed through mutateAmbient — same storage key the
      // toggle handler writes, so it must go through the same chain.
      await mutateAmbient(pattern, false);
      setSurfaceStatus(sharedHostNote(await surfaceRows(), origin) ?? "");
    } else {
      setSurfaceStatus("Page access could not be revoked.");
    }
  }
  await refreshSurfaces();
}

function setBindingsStatus(text: string): void {
  const el = document.getElementById("bindings-status");
  if (el !== null) {
    el.textContent = text;
  }
}

/**
 * Read-only here: the worker is the sole writer of bindings
 * (`service-binding-store.ts` holds the write-chain lock deploy-handlers.ts
 * relies on), so this page never touches storage for them directly — it reads
 * and mutates entirely by message, same as the deploy-readiness section in the
 * panel does.
 *
 * `ok: false` is a FAILED READ, never "no bindings" — rendering it as an empty
 * table would tell a user whose storage read failed that they have nothing
 * bound, and invite a rebind that reintroduces the very lost-update the
 * worker's write-chain lock exists to prevent. It gets its own renderer so it
 * can never be confused with `renderBindingsTable([], ...)`.
 */
async function refreshBindings(): Promise<void> {
  const host = document.getElementById("bindings-list");
  if (host === null) {
    return;
  }
  let res: unknown;
  try {
    res = await sendMessage({ kind: "service-bindings-list" });
  } catch {
    host.replaceChildren(renderBindingsError());
    return;
  }
  if (!isServiceBindingsListResponse(res) || !res.ok) {
    host.replaceChildren(renderBindingsError());
    return;
  }
  host.replaceChildren(
    renderBindingsTable(res.bindings, (binding) => {
      void onUnbind(binding);
    }),
  );
}

/**
 * Bumped by EVERY operation that mutates bindings (`onUnbind`, `onCorrect`).
 *
 * A check renders from its OWN response snapshot rather than re-reading the
 * list, and only the check button is disabled while it is in flight — the
 * per-row Unbind controls, and the correction buttons a previous check left on
 * screen, stay live. Without this counter a check whose reply lands after a
 * mutation repaints the pre-mutation table: an unbound row comes back from the
 * dead, carrying a working "Use …" button that would `service-bind` it into
 * existence again. Disabling Unbind for the duration would narrow that window
 * without closing it, since the correction path mutates too.
 *
 * So: capture it before the round trip, compare before painting, and let the
 * post-mutation table stand. Monotonic and never reset — only equality against
 * a captured value is ever asked of it.
 */
let bindingsGeneration = 0;

async function onUnbind(binding: ServiceBinding): Promise<void> {
  setBindingsStatus("");
  bindingsGeneration += 1;
  try {
    const res = await sendMessage({
      kind: "service-unbind",
      product: binding.product,
      origin: binding.origin,
      scope: binding.scope,
    });
    if (!isServiceBindResponse(res) || !res.ok) {
      setBindingsStatus("Couldn't remove that binding — please try again.");
    }
  } catch {
    setBindingsStatus("Couldn't reach the extension — please try again.");
  }
  await refreshBindings();
}

const CHECK_LABEL = "Check with Nimbus";

function checkButton(): HTMLButtonElement | null {
  const el = document.getElementById("bindings-check");
  return el instanceof HTMLButtonElement ? el : null;
}

/**
 * Check every stored binding against the gateway's current config (C10.3
 * slice 2; see `docs/architecture.md`, "Checking a stored binding for
 * staleness: two messages, not one") — USER-INITIATED ONLY, never on page
 * load. Options opens for several unrelated reasons (pairing, surfaces,
 * shortcuts, the brief log), and none of them should spend one request per
 * binding against a gateway that may not even be running.
 *
 * The response's rows already carry both the bindings and their verdicts, so
 * this renders straight from them rather than re-reading
 * `service-bindings-list` — one round trip answers both "what do I have" and
 * "does the gateway still agree".
 *
 * `keepStatus` exists for the one caller that has ALREADY written to the
 * status line and must not have it erased: `onCorrect` below re-checks after a
 * REFUSED correction, and the success path's `setBindingsStatus("")` would
 * otherwise wipe the refusal microseconds after it appeared — leaving a row
 * that still reads `disagrees`, the same button, and no explanation for why
 * the click did nothing. It suppresses only the CLEAR: a check that fails on
 * its own terms still writes its own message over the refusal, which is the
 * right precedence (that message is newer and at least as actionable), and
 * the refusal stands exactly when the check has nothing of its own to say.
 */
async function onCheckBindings(keepStatus = false): Promise<void> {
  const button = checkButton();
  const host = document.getElementById("bindings-list");
  if (button === null || host === null) {
    return;
  }
  // Captured BEFORE the round trip — see `bindingsGeneration`. `onCorrect`
  // bumps it before it awaits this, so the re-check it drives reads its own
  // post-mutation value and paints normally.
  const generation = bindingsGeneration;
  // Disabled for the duration of the check — a second click mid-flight would
  // race two renders against one table.
  button.disabled = true;
  button.textContent = "Checking…";
  try {
    const res = await sendMessage({ kind: "service-bindings-check" });
    if (!isServiceBindingsCheckResponse(res)) {
      setBindingsStatus("Unexpected response.");
      return;
    }
    if (!res.ok) {
      // Neither refusal alters or empties the table below: the bindings were
      // read successfully earlier (or at the last successful check) and are
      // still correct on screen — this is a fact about the check, not them.
      setBindingsStatus(
        res.reason === "not_paired"
          ? "Pair with a Nimbus gateway to check your bindings"
          : "Could not check your bindings — try again.",
      );
      return;
    }
    if (generation !== bindingsGeneration) {
      // The bindings changed while this was in flight, so these rows describe a
      // table that no longer exists. Discard the render — whatever the mutation
      // painted is the current truth — and do not clear the status either: the
      // one caller that passes `keepStatus` has a refusal on screen that
      // outranks anything a superseded check has to say.
      if (!keepStatus) {
        setBindingsStatus("Your bindings changed while that check ran — check again.");
      }
      return;
    }
    if (!keepStatus) {
      setBindingsStatus("");
    }
    const statuses = new Map<string, BindingCheckStatus>(
      res.rows.map((row) => [
        bindingKey(row.binding.origin, row.binding.product, row.binding.scope),
        row.status,
      ]),
    );
    host.replaceChildren(
      renderBindingsTable(
        res.rows.map((row) => row.binding),
        (binding) => void onUnbind(binding),
        statuses,
        (binding, proposedServiceId) => void onCorrect(binding, proposedServiceId),
      ),
    );
  } catch {
    // The message channel rejected — most often the MV3 service worker
    // restarting mid-call. The bindings on screen are untouched; only the
    // check itself failed, so only the status line says so.
    setBindingsStatus("Couldn't reach the extension — please try again.");
  } finally {
    // Restored in a `finally` — NOT after the try block — so a rejected
    // `send` above cannot leave the button stuck reading "Checking…" and
    // permanently disabled.
    button.disabled = false;
    button.textContent = CHECK_LABEL;
  }
}

/**
 * The correction goes through the existing `service-bind` message, exactly
 * like the panel's bind form — so `handleServiceBind`'s preflight validation
 * still applies (`docs/architecture.md`, "The service binding, and the map the
 * client keeps despite the gateway holding one too") and a proposed id the
 * gateway does not actually know is still refused. This never writes
 * `chrome.storage` directly; the worker is the sole writer of bindings.
 *
 * A refusal has to SURVIVE the re-check below — `unknown_service` is the exact
 * outcome the validated bind path exists to produce, and a user who is told
 * nothing simply clicks the unchanged button again. The panel keeps its
 * refusal note on screen for the same reason (`BIND_REFUSAL_NOTE`,
 * `deploy-section.ts`); `keepStatus` is how this surface does it.
 */
async function onCorrect(binding: ServiceBinding, proposedServiceId: string): Promise<void> {
  setBindingsStatus("");
  // A correction is a mutation like any other: bumped BEFORE the write, so a
  // check already in flight cannot paint over its result. See
  // `bindingsGeneration`.
  bindingsGeneration += 1;
  let refused = false;
  try {
    const res = await sendMessage({
      kind: "service-bind",
      binding: {
        product: binding.product,
        origin: binding.origin,
        scope: binding.scope,
        serviceId: proposedServiceId,
        // `exactOptionalPropertyTypes` is on: an explicit `defaultBranch:
        // undefined` is not the same type as an absent key.
        ...(binding.defaultBranch === undefined ? {} : { defaultBranch: binding.defaultBranch }),
      },
    });
    if (!isServiceBindResponse(res) || !res.ok) {
      refused = true;
      setBindingsStatus("Couldn't update that binding — please try again.");
    }
  } catch {
    // A rejected channel is NOT "the bind was refused" — nothing came back to
    // say either way — so the re-check below still has to run. The message is
    // preserved for the same reason a refusal's is.
    refused = true;
    setBindingsStatus("Couldn't reach the extension — please try again.");
  }
  // Re-ask rather than assume: the row's status is the worker's (and the
  // gateway's) to compute, not ours to guess, whether the correction landed
  // or was refused.
  await onCheckBindings(refused);
}

/**
 * Paint the disclosure log from the worker's copy.
 *
 * The try/catch is REQUIRED, same rule as `refreshShortcuts` and
 * `refreshPreviewToggle`: this is `void`-called from DOMContentLoaded, so a
 * rejecting read would surface as an unhandled rejection and fail the Vitest
 * run. On a failed read the section stays empty rather than claiming nothing has
 * ever been sent — which would be the one wrong thing to say here.
 */
async function refreshBriefLog(): Promise<void> {
  const host = document.getElementById("brief-log");
  if (host === null) {
    return;
  }
  try {
    const res: unknown = await sendMessage({ kind: "brief-log" });
    const entries = (res as { entries?: unknown }).entries;
    renderBriefLog(host, Array.isArray(entries) ? entries.filter(isBriefLogEntry) : []);
  } catch {
    /* leave the section as it is — see the doc comment */
  }
}

async function onClearBriefLog(): Promise<void> {
  try {
    await sendMessage({ kind: "brief-log-clear" });
  } catch {
    /* the refresh below still repaints from whatever the worker holds */
  }
  await refreshBriefLog();
}

async function onForgetTags(): Promise<void> {
  const status = document.getElementById("forget-tags-status");
  if (status !== null) {
    status.textContent = "";
  }
  let cleared = false;
  try {
    const res: unknown = await sendMessage({ kind: "tag-history-clear" });
    cleared = isTagHistoryClearResponse(res) && res.ok;
  } catch {
    /* reported through the status line below */
  }
  if (status !== null) {
    status.textContent = cleared ? "Tag history cleared." : "Couldn't clear the tag history.";
  }
}

function previewToggle(): HTMLInputElement | null {
  const el = document.getElementById("preview-toggle");
  return el instanceof HTMLInputElement ? el : null;
}

/**
 * Paints the switch from the stored preference.
 *
 * The try/catch is REQUIRED, not decoration — same rule as `refreshShortcuts`
 * above: this is `void`-called from DOMContentLoaded, so a rejecting read would
 * surface as an unhandled rejection and fail the Vitest run. On a failed read we
 * leave the checkbox at its markup default (checked), which matches
 * `isPreviewEnabled`'s own fail-safe: an unreadable preference means the preview
 * SHOWS, because a preview the user switched off is a minor annoyance and a send
 * without one is the outcome this whole surface exists to prevent.
 */
async function refreshPreviewToggle(): Promise<void> {
  const toggle = previewToggle();
  if (toggle === null) {
    return;
  }
  try {
    toggle.checked = await isPreviewEnabled();
  } catch {
    toggle.checked = true;
  }
}

/** A rejected write must not leave the box showing a state storage does not hold. */
async function onPreviewChange(): Promise<void> {
  const toggle = previewToggle();
  if (toggle === null) {
    return;
  }
  try {
    await setPreviewEnabled(toggle.checked);
  } catch {
    await refreshPreviewToggle();
  }
}

function indexToggle(): HTMLInputElement | null {
  const el = document.getElementById("index-toggle");
  return el instanceof HTMLInputElement ? el : null;
}

/**
 * On a failed read we leave the checkbox at its markup default (UNCHECKED),
 * matching `isIndexSearchEnabled`'s own fail-safe. This is the opposite of
 * `refreshPreviewToggle` above, deliberately: an unreadable preference must
 * never present a wider search as switched on.
 */
async function refreshIndexToggle(): Promise<void> {
  const toggle = indexToggle();
  if (toggle === null) {
    return;
  }
  try {
    toggle.checked = await isIndexSearchEnabled();
  } catch {
    toggle.checked = false;
  }
}

/** A rejected write must not leave the box showing a state storage does not hold. */
async function onIndexChange(): Promise<void> {
  const toggle = indexToggle();
  if (toggle === null) {
    return;
  }
  try {
    await setIndexSearchEnabled(toggle.checked);
  } catch {
    await refreshIndexToggle();
  }
}

function prereviewHintToggle(): HTMLInputElement | null {
  const el = document.getElementById("prereview-hint-toggle");
  return el instanceof HTMLInputElement ? el : null;
}

/**
 * The checkbox is the inverse of the stored flag: checked = the grant hint is
 * shown = not dismissed. Like `refreshPreviewToggle` (and unlike
 * `refreshIndexToggle`), a failed read leaves it checked, matching
 * `isPrereviewHintDismissed`'s own fail-safe: an unreadable preference shows the
 * hint. The try/catch is required for the same unhandled-rejection reason.
 */
async function refreshPrereviewHintToggle(): Promise<void> {
  const toggle = prereviewHintToggle();
  if (toggle === null) {
    return;
  }
  try {
    toggle.checked = !(await isPrereviewHintDismissed());
  } catch {
    toggle.checked = true;
  }
}

/** A rejected write must not leave the box showing a state storage does not hold. */
async function onPrereviewHintChange(): Promise<void> {
  const toggle = prereviewHintToggle();
  if (toggle === null) {
    return;
  }
  try {
    await setPrereviewHintDismissed(!toggle.checked);
  } catch {
    await refreshPrereviewHintToggle();
  }
}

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
async function refreshTranscriptLang(): Promise<void> {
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
async function onTranscriptLangChange(): Promise<void> {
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

function incidentsHintToggle(): HTMLInputElement | null {
  const el = document.getElementById("incidents-hint-toggle");
  return el instanceof HTMLInputElement ? el : null;
}

/** Same inverse mapping and fail-safe as the pre-review toggle: unreadable = shown. */
async function refreshIncidentsHintToggle(): Promise<void> {
  const toggle = incidentsHintToggle();
  if (toggle === null) {
    return;
  }
  try {
    toggle.checked = !(await isIncidentsHintDismissed());
  } catch {
    toggle.checked = true;
  }
}

/** A rejected write must not leave the box showing a state storage does not hold. */
async function onIncidentsHintChange(): Promise<void> {
  const toggle = incidentsHintToggle();
  if (toggle === null) {
    return;
  }
  try {
    await setIncidentsHintDismissed(!toggle.checked);
  } catch {
    await refreshIncidentsHintToggle();
  }
}

function onAmbientChange(event: Event): Promise<void> {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.dataset["action"] !== "ambient") {
    return Promise.resolve();
  }
  const pattern = target.dataset["pattern"] ?? "";
  if (pattern === "") {
    return Promise.resolve();
  }
  return mutateAmbient(pattern, target.checked);
}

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
  document.getElementById("preview-toggle")?.addEventListener("change", () => {
    void onPreviewChange();
  });
  document.getElementById("index-toggle")?.addEventListener("change", () => {
    void onIndexChange();
  });
  document.getElementById("prereview-hint-toggle")?.addEventListener("change", () => {
    void onPrereviewHintChange();
  });
  document.getElementById("transcript-lang")?.addEventListener("change", () => {
    void onTranscriptLangChange();
  });
  document.getElementById("incidents-hint-toggle")?.addEventListener("change", () => {
    void onIncidentsHintChange();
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
  void refreshPreviewToggle();
  void refreshIndexToggle();
  void refreshPrereviewHintToggle();
  void refreshIncidentsHintToggle();
  void refreshTranscriptLang();
  void refreshBriefLog();
});
