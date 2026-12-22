/** Reading the change lane: the deployment, the pull request and the CI run. */

import { bool, nullable, num, str } from "../guard-primitives.ts";
import { isObject } from "../is-object.ts";
import { isLaneSkip } from "./values.ts";
import type { CiView, DeploymentView, IncidentChangeLane, PrView } from "./views.ts";

/** A nullable sub-object: null passes as null, anything else must parse. */
function parseNullable<T>(raw: unknown, parse: (x: unknown) => T | null): T | null | undefined {
  if (raw === null) {
    return null;
  }
  return parse(raw) ?? undefined;
}

function parseDeployment(v: unknown): DeploymentView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !str(v["provider"]) ||
    !str(v["environment"]) ||
    !str(v["sha"]) ||
    !str(v["ref"]) ||
    !num(v["startedAtMs"]) ||
    !nullable(v["finishedAtMs"], num) ||
    !str(v["conclusion"]) ||
    !num(v["minutesBeforeOpen"])
  ) {
    return null;
  }
  return {
    id: v["id"],
    title: v["title"],
    url: v["url"],
    provider: v["provider"],
    environment: v["environment"],
    sha: v["sha"],
    ref: v["ref"],
    startedAtMs: v["startedAtMs"],
    finishedAtMs: v["finishedAtMs"],
    conclusion: v["conclusion"],
    minutesBeforeOpen: v["minutesBeforeOpen"],
  };
}

function parsePr(v: unknown): PrView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !str(v["service"]) ||
    !nullable(v["mergedAtMs"], num) ||
    !nullable(v["additions"], num) ||
    !nullable(v["deletions"], num) ||
    !nullable(v["changedFiles"], num)
  ) {
    return null;
  }
  return {
    id: v["id"],
    title: v["title"],
    url: v["url"],
    service: v["service"],
    mergedAtMs: v["mergedAtMs"],
    additions: v["additions"],
    deletions: v["deletions"],
    changedFiles: v["changedFiles"],
  };
}

function parseCi(v: unknown): CiView | null {
  if (
    !isObject(v) ||
    !str(v["id"]) ||
    !str(v["title"]) ||
    !nullable(v["url"], str) ||
    !str(v["service"]) ||
    !nullable(v["conclusion"], str) ||
    !num(v["atMs"])
  ) {
    return null;
  }
  return {
    id: v["id"],
    title: v["title"],
    url: v["url"],
    service: v["service"],
    conclusion: v["conclusion"],
    atMs: v["atMs"],
  };
}

export function parseChange(v: unknown): IncidentChangeLane | null {
  if (
    !isObject(v) ||
    !nullable(v["skipped"], isLaneSkip) ||
    !nullable(v["graphCorrelated"], bool)
  ) {
    return null;
  }
  const deployment = parseNullable(v["deployment"], parseDeployment);
  const pr = parseNullable(v["pr"], parsePr);
  const ci = parseNullable(v["ci"], parseCi);
  if (deployment === undefined || pr === undefined || ci === undefined) {
    return null;
  }
  return { skipped: v["skipped"], deployment, graphCorrelated: v["graphCorrelated"], pr, ci };
}
