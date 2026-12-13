// src/panel/deploy/deploy-section.ts
// The deploy-readiness section's controller (C10). Asks the worker for a
// verdict on mount, renders one of four states — loading, bound verdict,
// unbound bind form, refusal — and re-asks after a successful bind. No
// chrome.*, no fetch: it is handed `send` by its caller, same shape as every
// other panel-in-page.ts message round trip, so it stays unit-testable in
// jsdom like the renderer it calls.
import {
  type DeployRefusal,
  isDeployPreflightResponse,
  isServiceBindResponse,
  type ServiceBindResponse,
  type ServiceResolutionOutcome,
} from "../../shared/messages.ts";
import type { Product, SurfaceKind } from "../../shared/types.ts";
import {
  renderBindForm,
  renderDeployBody,
  renderDoraLink,
  renderSectionFrame,
} from "./deploy-view.ts";

/** The only surfaces a deploy binding can be keyed by. `home` carries no scope
 *  at all (see the recognition doc comment on `Recognition.scope`); `file` has
 *  both forge coordinates but is excluded on judgment. */
export const DEPLOY_SURFACES: readonly SurfaceKind[] = ["pr", "build"];

export function deployBelongsOnSurface(kind: SurfaceKind): boolean {
  return DEPLOY_SURFACES.includes(kind);
}

/** No `kind`: the surface decision is `deployBelongsOnSurface`'s, made at the
 *  call site BEFORE this mounts, and a copy carried in here would be a second
 *  place for it to be decided — read by nothing. */
export type DeployCtx = {
  readonly product: Product;
  /** The matched `Recognition.origin` — part of the binding identity alongside
   *  `product`/`scope` (see `ServiceBinding.origin`). Required here, unlike on
   *  `Recognition`, because this ctx exists only once a page has recognised, at
   *  which point the origin is always known. */
  readonly origin: string;
  readonly scope: string;
  /** The page's own branch, from the resolve answer's `item.branch`. Usually
   *  absent on the first mount, which precedes resolve — see `ctxKey`. */
  readonly targetRef?: string;
};

export type Send = (msg: unknown) => Promise<unknown>;

/** Single-sourced from `ServiceBindResponse`'s refusal arm rather than a second
 *  hand-typed literal list — the drift class `PRODUCT_IDS`'s doc comment warns
 *  about, one union over. */
type BindRefusal = Extract<ServiceBindResponse, { readonly ok: false }>["reason"];

/** Shared by both refusal maps below rather than hand-typed in each — the same
 *  guard failure reads the same way whether it came from asking or binding. */
const MALFORMED_NOTE = "Nimbus sent back something this panel couldn't parse.";

const BIND_REFUSAL_NOTE: Record<BindRefusal, (serviceId: string) => string> = {
  unknown_service: (id) => `Nimbus has no [metrics.dora.${id}] block configured for that id.`,
  unreachable: () => "Nimbus could not be reached to bind that service.",
  server_error: () => "Nimbus hit an error binding that service — try again.",
  malformed: () => MALFORMED_NOTE,
};

const PREFLIGHT_REFUSAL_NOTE: Record<Exclude<DeployRefusal, "unbound">, string> = {
  unreachable: "Nimbus could not reach the deploy checks for this service.",
  server_error: "Nimbus hit an error checking deploy readiness.",
  malformed: MALFORMED_NOTE,
};

const KEY = Symbol.for("nimbus.deploy.key");
/** The live mount's identity — a fresh object per mount. See `isCurrent`. */
const MOUNT = Symbol.for("nimbus.deploy.mount");

type MarkedHost = HTMLElement & { [KEY]?: string; [MOUNT]?: object };

/** `targetRef` is part of the key so a resolve that lands after the first
 *  mount re-asks with the page's branch, rather than leaving the verdict on the
 *  binding's default branch. */
function ctxKey(ctx: DeployCtx): string {
  return `${ctx.origin}:${ctx.product}:${ctx.scope}:${ctx.targetRef ?? ""}`;
}

function statusParagraph(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

/**
 * `mountDeploySection` is **idempotent for an unchanged `ctx`**: `paint()` in
 * panel-in-page.ts calls this on roughly twenty occasions — every ambient
 * tick, every related load, every lane transition — and a section that re-asked
 * on each one would both spend a request and wipe out whatever the user was
 * typing into the bind input. The key lives ON THE HOST, not in module state,
 * because panel.js re-evaluates in a fresh scope per injection (see
 * `createPanel`'s own doc comment on the same tradeoff) — a host-scoped key
 * needs no reset step for that same reason.
 *
 * The host is also where the section's frame is built: the title is painted
 * ONCE here and every state below repaints `body` instead of the host, so the
 * heading survives all four transitions.
 */
export function mountDeploySection(host: HTMLElement, ctx: DeployCtx, send: Send): void {
  const key = ctxKey(ctx);
  const marked: MarkedHost = host;
  if (marked[KEY] === key) {
    return;
  }
  marked[KEY] = key;
  const token = {};
  marked[MOUNT] = token;

  const doc = host.ownerDocument ?? document;
  // Panel-in-page.ts creates this element bare; the section owns its own
  // presentation, so it claims the class rather than making its caller know it.
  host.className = "nimbus-deploy-section";
  const { title, body } = renderSectionFrame(doc);
  // Focusable by script only: the panel lands a `deploy` intent's focus here,
  // and while it reads "Checking deploy readiness…" the section has no
  // focusable control of its own.
  title.tabIndex = -1;
  host.replaceChildren(title, body);

  /**
   * Is THIS mount still the host's live one — not unmounted, not replaced by a
   * newer mount? Checked after every `await` that could resolve late — the same
   * `generation`-counter idiom `panel-in-page.ts` uses throughout (see e.g.
   * `loadHeader`'s own `gen !== generation` guard), kept on the host instead of
   * in module state for the reason `KEY` is.
   *
   * Identity is the per-mount TOKEN, never the ctx string: idempotency is the
   * ctx string's job, and the two differ exactly when it matters. Unmount and a
   * remount of the SAME ctx (PR → another page → same PR) write the same string
   * back, so a string check would let the first mount's late bind pass as current
   * and fire a second ask from a detached body; the token is a new object.
   * A slow response that failed this check must render NOTHING: painting a
   * stale verdict, or worse a stale bind form whose closure still points at
   * the OLD product/origin/scope, over a newer page's content would be silently
   * wrong, not merely late.
   */
  function isCurrent(): boolean {
    return marked[MOUNT] === token;
  }

  function renderMalformed(): void {
    body.replaceChildren(statusParagraph(doc, "nimbus-deploy__gap", MALFORMED_NOTE));
  }

  function renderRefusal(reason: Exclude<DeployRefusal, "unbound">): void {
    body.replaceChildren(
      statusParagraph(doc, "nimbus-deploy__gap", PREFLIGHT_REFUSAL_NOTE[reason]),
    );
  }

  function renderBindFormState(
    seed: string,
    resolution: ServiceResolutionOutcome,
    note?: string,
  ): void {
    const form = renderBindForm(doc, seed, resolution, note);
    form.addEventListener("submit", (event) => {
      event.preventDefault();
      const input = form.querySelector("input");
      const serviceId = (input?.value ?? "").trim();
      if (serviceId === "") {
        return;
      }
      submitBind(serviceId, resolution).catch(() => {
        // A rejected `send` means the message channel closed before an answer
        // arrived — most often the MV3 service worker restarting mid-call.
        // Nothing was parsed, so the malformed note would misattribute the
        // cause; the `unreachable` refusal already exists for exactly this.
        if (isCurrent()) {
          renderRefusal("unreachable");
        }
      });
    });
    // The note — resolution or refusal — is rendered INSIDE the form by
    // `renderBindForm` now (`.nimbus-deploy__resolution`), not as a second,
    // separate status paragraph here: doubling it up would either repeat the
    // sentence or require this closure to duplicate `resolutionNote`'s switch.
    body.replaceChildren(form);
  }

  async function ask(): Promise<void> {
    const res = await send({
      kind: "deploy-preflight",
      product: ctx.product,
      origin: ctx.origin,
      scope: ctx.scope,
      ...(ctx.targetRef === undefined ? {} : { targetRef: ctx.targetRef }),
    });
    if (!isCurrent()) {
      // A newer mount has already repainted this host — this answer is about
      // a page nobody is looking at anymore.
      return;
    }
    if (!isDeployPreflightResponse(res)) {
      renderMalformed();
      return;
    }
    if (res.ok) {
      const serviceId = res.serviceId;
      body.replaceChildren(
        renderDeployBody(doc, res.preflight, res.refBasis),
        renderDoraLink(doc, serviceId, () => {
          // No reply by design (`OpenDoraRequest`); nothing to await.
          void send({ kind: "open-dora", serviceId }).catch(() => undefined);
        }),
      );
      return;
    }
    if (res.reason === "unbound") {
      const seed =
        res.resolution.kind === "resolved" || res.resolution.kind === "ambiguous"
          ? res.resolution.serviceId
          : res.guessServiceId;
      renderBindFormState(seed, res.resolution);
      return;
    }
    renderRefusal(res.reason);
  }

  async function submitBind(
    serviceId: string,
    resolution: ServiceResolutionOutcome,
  ): Promise<void> {
    const res = await send({
      kind: "service-bind",
      binding: { product: ctx.product, origin: ctx.origin, scope: ctx.scope, serviceId },
    });
    if (!isCurrent()) {
      // The page navigated while this bind was in flight. The request already
      // went out for the product/origin/scope that was current when the user clicked
      // Bind — that part is correct — but rendering its answer here, over
      // whatever the NEW mount has since painted, is exactly the stale-form
      // bug this guard exists to prevent: a bind form built from this closure
      // still targets the OLD product/origin/scope were the user to submit it again.
      return;
    }
    if (!isServiceBindResponse(res)) {
      renderMalformed();
      return;
    }
    if (res.ok) {
      // Re-ask rather than assume: the bind just landed on the worker side, and
      // the verdict it unlocks is the worker's to compute, not ours to guess —
      // this is the "without a page refresh" half of the requirement.
      await ask();
      return;
    }
    renderBindFormState(serviceId, resolution, BIND_REFUSAL_NOTE[res.reason](serviceId));
  }

  body.replaceChildren(statusParagraph(doc, "nimbus-deploy__status", "Checking deploy readiness…"));
  ask().catch(() => {
    // Same reasoning as `submitBind`'s catch above: a rejected `send` means
    // nothing arrived to parse, so this is `unreachable`, not `malformed`.
    if (isCurrent()) {
      renderRefusal("unreachable");
    }
  });
}

/**
 * Take the section off `host`: empty it, drop the class `mountDeploySection`
 * claimed, and forget both the ctx key and the mount token — so the next mount
 * of ANY ctx, the same one included, builds afresh, and any reply still in
 * flight for the old mount finds itself no longer current and renders nothing.
 *
 * The panel keeps one permanent deploy host and calls this off a deploy
 * surface; a bare `replaceChildren()` would leave the key set, and the next
 * same-ctx mount would no-op into an empty host.
 */
export function unmountDeploySection(host: HTMLElement): void {
  const marked: MarkedHost = host;
  delete marked[KEY];
  delete marked[MOUNT];
  host.className = "";
  host.replaceChildren();
}
