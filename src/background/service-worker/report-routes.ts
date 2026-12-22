// The ledger reads, deploy readiness and service bindings, DORA, pre-review and the incident record.
import { openExtensionPage } from "../../browser/tabs.ts";
import { doraPagePath } from "../../shared/dora.ts";
import {
  isDeployPreflightRequest,
  isDoraMetricsRequest,
  isEgressProveRequest,
  isEgressVerifyRequest,
  isEgressWindowRequest,
  isIncidentRequest,
  isIncidentsHintDismissRequest,
  isMetricsStatsRequest,
  isOpenDoraRequest,
  isPrereviewDismissRequest,
  isPrereviewRequest,
  isServiceBindingsCheckRequest,
  isServiceBindingsListRequest,
  isServiceBindRequest,
  isServiceUnbindRequest,
} from "../../shared/messages.ts";
import {
  handleDeployPreflight,
  handleServiceBind,
  handleServiceBindingsCheck,
  handleServiceBindingsList,
  handleServiceUnbind,
} from "../deploy-handlers.ts";
import { handleDoraMetrics, handleMetricsStats } from "../dora-handlers.ts";
import { handleEgressProve, handleEgressVerify, handleEgressWindow } from "../egress-handlers.ts";
import { handleIncident, handleIncidentsHintDismiss } from "../incident-handlers.ts";
import { handlePrereview, handlePrereviewDismiss } from "../prereview-handlers.ts";
import { deployDeps, egressDeps, incidentDeps, prereviewDeps } from "./read-deps.ts";
import { answers, on, type RoutesFor } from "./routing.ts";

/** A failed reply names the REQUEST's kind: each caller narrows on its own discriminant. */
const serverError = ({ kind }: { readonly kind: string }): unknown => ({
  kind,
  ok: false,
  reason: "server_error",
});

export const ledgerRoutes: RoutesFor<"egress-window" | "egress-verify" | "egress-prove"> = {
  "egress-window": answers(
    isEgressWindowRequest,
    (message) => handleEgressWindow(egressDeps, message),
    serverError,
  ),
  "egress-verify": answers(
    isEgressVerifyRequest,
    (message) => handleEgressVerify(egressDeps, message),
    serverError,
  ),
  "egress-prove": answers(
    isEgressProveRequest,
    (message) => handleEgressProve(egressDeps, message),
    serverError,
  ),
};

// Each arm is guard-narrowed before the handler ever sees the payload —
// `handleServiceBind` reads `req.binding.defaultBranch` unguarded, trusting that
// `isServiceBindRequest` has already rejected a malformed one.
export const deployRoutes: RoutesFor<
  | "deploy-preflight"
  | "service-bind"
  | "service-unbind"
  | "service-bindings-list"
  | "service-bindings-check"
> = {
  // The item id rides on the message, put there by the panel, which has already
  // resolved the page. Absent is normal, not an error.
  "deploy-preflight": answers(
    isDeployPreflightRequest,
    (message) => handleDeployPreflight(message, deployDeps),
    serverError,
  ),
  "service-bind": answers(
    isServiceBindRequest,
    (message) => handleServiceBind(message, deployDeps),
    serverError,
  ),
  "service-unbind": answers(
    isServiceUnbindRequest,
    (message) => handleServiceUnbind(message, deployDeps),
    () => ({ kind: "service-bind", ok: false, reason: "server_error" }),
  ),
  "service-bindings-list": answers(
    isServiceBindingsListRequest,
    () => handleServiceBindingsList(deployDeps),
    () => ({ kind: "service-bindings-list", ok: false }),
  ),
  "service-bindings-check": answers(
    isServiceBindingsCheckRequest,
    () => handleServiceBindingsCheck(deployDeps),
    serverError,
  ),
};

export const doraRoutes: RoutesFor<"dora-metrics" | "metrics-stats" | "open-dora"> = {
  "dora-metrics": answers(
    isDoraMetricsRequest,
    (message) => handleDoraMetrics(message, deployDeps),
    serverError,
  ),
  "metrics-stats": answers(
    isMetricsStatsRequest,
    (message) => handleMetricsStats(message, deployDeps),
    serverError,
  ),
  "open-dora": on(isOpenDoraRequest, (message) => {
    // No reply — see `OpenDoraRequest`. `false` closes the channel.
    openExtensionPage(doraPagePath(message.serviceId));
    return false;
  }),
};

export const prereviewRoutes: RoutesFor<"prereview" | "prereview-dismiss"> = {
  prereview: answers(
    isPrereviewRequest,
    (message) => handlePrereview(message, prereviewDeps),
    serverError,
  ),
  "prereview-dismiss": on(isPrereviewDismissRequest, (_message, respond) => {
    // No `.catch`: `handlePrereviewDismiss` never rejects — it folds a failed
    // write into `ok: false` itself, so a catch arm here could never run.
    void handlePrereviewDismiss(prereviewDeps).then(respond);
    return true;
  }),
};

export const incidentRoutes: RoutesFor<"incident" | "incidents-hint-dismiss"> = {
  incident: answers(
    isIncidentRequest,
    (message) => handleIncident(message, incidentDeps),
    serverError,
  ),
  "incidents-hint-dismiss": on(isIncidentsHintDismissRequest, (_message, respond) => {
    // No `.catch`: `handleIncidentsHintDismiss` never rejects.
    void handleIncidentsHintDismiss(incidentDeps).then(respond);
    return true;
  }),
};
