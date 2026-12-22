// The incident record the view tests render.

import { INCIDENT_RESPONSE } from "../../../scripts/screenshots/gateway-fixtures.ts";
import { renderIncidentRecord } from "../../../src/panel/incident/incident-view.ts";
import { type IncidentView, parseIncidentResponseBody } from "../../../src/shared/incident.ts";

type Mutable<T> = T extends readonly (infer U)[]
  ? Mutable<U>[]
  : T extends object
    ? { -readonly [K in keyof T]: Mutable<T[K]> }
    : T;

export const BASE = parseIncidentResponseBody(INCIDENT_RESPONSE) as IncidentView;
/** One minute after the fixture was assembled; the trigger opened 10 min before that. */
export const NOW = 1_760_000_600_000 + 60_000;

export function view(mutate: (v: Mutable<IncidentView>) => void = () => {}): IncidentView {
  const v = structuredClone(BASE) as unknown as Mutable<IncidentView>;
  mutate(v);
  return v as IncidentView;
}

export const text = (el: Element | null): string => el?.textContent ?? "";
export const render = (v: IncidentView = BASE): HTMLElement =>
  renderIncidentRecord(document, v, NOW);
export const part = (el: HTMLElement, cls: string): HTMLElement | null =>
  el.querySelector<HTMLElement>(`.nimbus-incident__${cls}`);
