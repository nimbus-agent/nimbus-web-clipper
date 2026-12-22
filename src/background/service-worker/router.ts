// The message router: the request's kind picks its route from one table, which
// does not compile unless every kind in `ExtensionRequest` has an entry.
import type { MessageSender } from "../../browser/runtime.ts";
import { isObject } from "../../shared/is-object.ts";
import { briefRoutes, passageRoutes, refusedBrief } from "./brief-routes.ts";
import { captureRoutes } from "./capture-routes.ts";
import { pageRoutes } from "./page-routes.ts";
import { paletteRoutes } from "./palette-routes.ts";
import { queueRoutes } from "./queue-routes.ts";
import {
  deployRoutes,
  doraRoutes,
  incidentRoutes,
  ledgerRoutes,
  prereviewRoutes,
} from "./report-routes.ts";
import { type RequestKind, type Respond, type RoutesFor, wrapRespond } from "./routing.ts";

const routes: RoutesFor<RequestKind> = {
  ...captureRoutes,
  ...queueRoutes,
  ...pageRoutes,
  ...briefRoutes,
  ...passageRoutes,
  ...ledgerRoutes,
  ...deployRoutes,
  ...doraRoutes,
  ...prereviewRoutes,
  ...incidentRoutes,
  ...paletteRoutes,
};

function isRequestKind(kind: unknown): kind is RequestKind {
  return typeof kind === "string" && Object.hasOwn(routes, kind);
}

/**
 * The reply to a message its route refused, for the families whose callers wait
 * on one even then; `null` for everything else.
 */
function refusal(message: unknown): unknown {
  if (isObject(message)) {
    const kind = message["kind"];
    // The REQUEST's kind, not a fixed one: each caller narrows on its own
    // discriminant, and an `egress-window` reply to a verify request does not
    // match that request's response union.
    if (typeof kind === "string" && kind.startsWith("egress-")) {
      return { kind, ok: false, reason: "server_error" };
    }
  }
  return refusedBrief(message);
}

export function onMessage(message: unknown, rawRespond: Respond, sender: MessageSender): boolean {
  const respond = wrapRespond(rawRespond);
  const kind = isObject(message) ? message["kind"] : undefined;
  const routed = isRequestKind(kind) ? routes[kind].run(message, respond, sender) : null;
  // `??`, not `||`: a route that handled the message by answering synchronously
  // returns `false`, and that must stand — only `null` means "not handled".
  if (routed !== null) {
    return routed;
  }
  const reply = refusal(message);
  if (reply === null) {
    return false;
  }
  void Promise.resolve(reply).then(respond);
  return true;
}
