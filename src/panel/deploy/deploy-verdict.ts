// The deploy section's exchange with the worker, drawn into its body: the
// verdict, the bind form, or a refusal.
import {
  type DeployRefusal,
  isDeployPreflightResponse,
  isServiceBindResponse,
  type ServiceBindResponse,
  type ServiceResolutionOutcome,
} from "../../shared/messages.ts";
import type { DeployCtx, Send } from "./deploy-section.ts";
import {
  couldNotEvaluateLine,
  GAP_NOTE,
  renderBindForm,
  renderDeployBody,
  renderDoraLink,
} from "./deploy-view.ts";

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

const PREFLIGHT_REFUSAL_NOTE: Record<
  Exclude<DeployRefusal, "unbound" | "unknown_service">,
  string
> = {
  unreachable: "Nimbus could not reach the deploy checks for this service.",
  server_error: "Nimbus hit an error checking deploy readiness.",
  malformed: MALFORMED_NOTE,
};

function statusParagraph(doc: Document, className: string, text: string): HTMLElement {
  const p = doc.createElement("p");
  p.className = className;
  p.textContent = text;
  return p;
}

/** Asks for `ctx`'s verdict and keeps `body` showing where that exchange stands. */
export function showDeployVerdict(mount: {
  doc: Document;
  body: HTMLElement;
  ctx: DeployCtx;
  send: Send;
  /** False once the host was unmounted or mounted again: draw nothing more. */
  isCurrent: () => boolean;
}): void {
  const { doc, body, ctx, send, isCurrent } = mount;

  function renderMalformed(): void {
    body.replaceChildren(statusParagraph(doc, "nimbus-deploy__gap", MALFORMED_NOTE));
  }

  function renderRefusal(reason: Exclude<DeployRefusal, "unbound" | "unknown_service">): void {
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
    if (res.reason === "unknown_service") {
      // The two sentences an older gateway's all-`unknown_service` answer draws.
      body.replaceChildren(
        statusParagraph(
          doc,
          "nimbus-deploy__verdict nimbus-deploy__verdict--warn",
          couldNotEvaluateLine(res.serviceId),
        ),
        statusParagraph(doc, "nimbus-deploy__gap", GAP_NOTE.unknown_service),
      );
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
