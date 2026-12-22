import { describe, expect, it } from "vitest";
import { INCIDENT_RESPONSE } from "../../scripts/screenshots/gateway-fixtures.ts";
import { parseIncidentResponseBody, parseIncidentView } from "../../src/shared/incident.ts";
import { wrongTypes } from "./helpers/wrong-types.ts";

const view = parseIncidentResponseBody(INCIDENT_RESPONSE);

describe("parseIncidentView", () => {
  it("accepts the view the HTTP parser builds", () => {
    expect(view).not.toBeNull();
    expect(parseIncidentView(view)).toEqual(view);
  });

  it.each(wrongTypes(view))("rejects a wrong type at $path", ({ value }) => {
    expect(parseIncidentView(value)).toBeNull();
  });
});
