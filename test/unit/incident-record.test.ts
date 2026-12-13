import { describe, expect, it } from "vitest";
import { INCIDENT_RESPONSE } from "../../scripts/screenshots/gateway-fixtures.ts";
import {
  INCIDENT_MISS_REASONS,
  isIncidentMissReason,
  parseIncidentResponseBody,
  parseIncidentView,
} from "../../src/shared/incident.ts";

type Json = Record<string, unknown>;

function envelope(): Json {
  return JSON.parse(JSON.stringify(INCIDENT_RESPONSE)) as Json;
}

/** The envelope with `edit` applied to a deep copy of its `record`. */
function withRecord(edit: (record: Json) => void): Json {
  const env = envelope();
  edit(env["record"] as Json);
  return env;
}

function at(obj: Json, key: string): Json {
  return obj[key] as Json;
}

const r = INCIDENT_RESPONSE.record;

/** A lane entry as the view holds it: the gateway's `rule` label is dropped. */
function withoutRule<T extends { readonly rule: string }>(entry: T): Omit<T, "rule"> {
  const { rule: _rule, ...rest } = entry;
  return rest;
}

const EXPECTED_VIEW = {
  status: "open",
  version: 3,
  assembledAtMs: 1_760_000_600_000,
  trigger: {
    itemId: r.trigger.itemId,
    service: r.trigger.service,
    type: r.trigger.type,
    title: r.trigger.title,
    url: r.trigger.url,
    status: r.trigger.status,
    severity: r.trigger.severity,
    opened: r.trigger.opened,
    closed: r.trigger.closed,
  },
  binding: { bound: true, service: "checkout", unboundReason: null },
  change: {
    skipped: r.change.skipped,
    deployment: withoutRule(r.change.deployment),
    graphCorrelated: r.change.graphCorrelated,
    pr: withoutRule(r.change.pr),
    ci: withoutRule(r.change.ci),
  },
  concurrent: {
    skipped: r.concurrent.skipped,
    total: r.concurrent.total,
    records: r.concurrent.records.map(withoutRule),
  },
  prior: {
    skipped: r.prior.skipped,
    total: r.prior.total,
    incidents: r.prior.incidents.map(withoutRule),
  },
  gaps: r.gaps,
  freshness: { rows: r.freshness.rows, chatToMs: r.freshness.chatToMs },
};

describe("parseIncidentResponseBody", () => {
  it("keeps every field the panel renders", () => {
    expect(parseIncidentResponseBody(INCIDENT_RESPONSE)).toEqual(EXPECTED_VIEW);
  });

  it("drops the lanes and fields the panel never renders", () => {
    const view = parseIncidentResponseBody(INCIDENT_RESPONSE) as unknown as Json;
    for (const key of ["chat", "data", "onCall", "history", "counts", "markdown", "id", "record"]) {
      expect(view).not.toHaveProperty(key);
    }
    expect(at(view, "binding")).not.toHaveProperty("via");
    expect(at(view, "freshness")).not.toHaveProperty("onCallStale");
    for (const key of [
      "providerId",
      "statusRaw",
      "severityRaw",
      "firstObservedMs",
      "assigneeCount",
      "slaStatus",
    ]) {
      expect(at(view, "trigger")).not.toHaveProperty(key);
    }
  });

  it("builds fresh objects, never the input's", () => {
    const view = parseIncidentResponseBody(INCIDENT_RESPONSE);
    expect(view?.change).not.toBe(INCIDENT_RESPONSE.record.change);
    expect(view?.change.deployment).not.toBe(INCIDENT_RESPONSE.record.change.deployment);
    expect(view?.gaps[0]).not.toBe(INCIDENT_RESPONSE.record.gaps[0]);
    expect(view?.freshness.rows[0]).not.toBe(INCIDENT_RESPONSE.record.freshness.rows[0]);
  });

  it("drops keys a lane entry smuggles in", () => {
    const view = parseIncidentResponseBody(
      withRecord((rec) => {
        at(at(rec, "change"), "deployment")["extra"] = "x";
        (at(rec, "gaps") as unknown as Json[])[0] = {
          category: "empty_index",
          detail: "d",
          extra: 1,
        };
      }),
    ) as unknown as Json;
    expect(at(at(view, "change"), "deployment")).not.toHaveProperty("extra");
    expect((view["gaps"] as Json[])[0]).toEqual({ category: "empty_index", detail: "d" });
  });

  it("rejects a record from a newer schema", () => {
    expect(parseIncidentResponseBody(withRecord((rec) => (rec["schema"] = 2)))).toBeNull();
  });

  it("rejects a non-object, a missing record and a bad envelope", () => {
    expect(parseIncidentResponseBody(null)).toBeNull();
    expect(parseIncidentResponseBody("x")).toBeNull();
    const noRecord = envelope();
    delete noRecord["record"];
    expect(parseIncidentResponseBody(noRecord)).toBeNull();
    expect(parseIncidentResponseBody({ ...envelope(), version: "3" })).toBeNull();
    expect(parseIncidentResponseBody({ ...envelope(), status: "paused" })).toBeNull();
    expect(parseIncidentResponseBody({ ...envelope(), assembledAtMs: null })).toBeNull();
  });

  it("rejects a trigger status outside the closed union", () => {
    expect(
      parseIncidentResponseBody(withRecord((rec) => (at(rec, "trigger")["status"] = "paused"))),
    ).toBeNull();
  });

  it("rejects a time basis outside the closed union", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => (at(at(rec, "trigger"), "opened")["basis"] = "guess")),
      ),
    ).toBeNull();
  });

  it.each(["excluded", "unknown", "metadata_unreadable"])(
    "accepts unboundReason %s on an unbound record",
    (reason) => {
      const view = parseIncidentResponseBody(
        withRecord((rec) => {
          rec["binding"] = { bound: false, service: null, via: null, unboundReason: reason };
        }),
      );
      expect(view?.binding).toEqual({ bound: false, service: null, unboundReason: reason });
    },
  );

  it("rejects an unboundReason outside the closed union", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => (at(rec, "binding")["unboundReason"] = "other")),
      ),
    ).toBeNull();
  });

  it("rejects a change.skipped outside the closed union and accepts a skipped lane", () => {
    expect(
      parseIncidentResponseBody(withRecord((rec) => (at(rec, "change")["skipped"] = "later"))),
    ).toBeNull();
    const skipped = parseIncidentResponseBody(
      withRecord((rec) => {
        rec["change"] = {
          skipped: "unbound",
          deployment: null,
          graphCorrelated: null,
          pr: null,
          ci: null,
        };
      }),
    );
    expect(skipped?.change).toEqual({
      skipped: "unbound",
      deployment: null,
      graphCorrelated: null,
      pr: null,
      ci: null,
    });
  });

  it("rejects a concurrent.skipped of unbound (only no_open_time skips it)", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => (at(rec, "concurrent")["skipped"] = "unbound")),
      ),
    ).toBeNull();
  });

  it("rejects a prior incident whose closedBasis is not a time basis", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => {
          (at(at(rec, "prior"), "incidents") as unknown as Json[])[0] = {
            ...r.prior.incidents[0],
            closedBasis: 1,
          };
        }),
      ),
    ).toBeNull();
  });

  it("ignores rule labels it has never seen, and never puts a rule in the view", () => {
    const view = parseIncidentResponseBody(
      withRecord((rec) => {
        const change = at(rec, "change");
        at(change, "deployment")["rule"] = "nearest";
        at(change, "pr")["rule"] = "new_pr_rule";
        at(change, "ci")["rule"] = "new_ci_rule";
        (at(at(rec, "concurrent"), "records") as unknown as Json[])[0] = {
          ...r.concurrent.records[0],
          rule: "concurrent_60m",
        };
        (at(at(rec, "prior"), "incidents") as unknown as Json[])[0] = {
          ...r.prior.incidents[0],
          rule: "same_repo_prior",
        };
      }),
    );
    expect(view).toEqual(EXPECTED_VIEW);
    expect(view?.change.deployment).not.toHaveProperty("rule");
    expect(view?.change.pr).not.toHaveProperty("rule");
    expect(view?.change.ci).not.toHaveProperty("rule");
    expect(view?.concurrent.records[0]).not.toHaveProperty("rule");
    expect(view?.prior.incidents[0]).not.toHaveProperty("rule");
  });

  it("accepts a lane that ran but found no deployment", () => {
    const view = parseIncidentResponseBody(
      withRecord((rec) => {
        rec["change"] = {
          skipped: null,
          deployment: null,
          graphCorrelated: null,
          pr: null,
          ci: null,
        };
      }),
    );
    expect(view?.change).toEqual({
      skipped: null,
      deployment: null,
      graphCorrelated: null,
      pr: null,
      ci: null,
    });
  });

  it("rejects the record when one concurrent record is malformed", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => {
          (at(at(rec, "concurrent"), "records") as unknown as Json[]).push({
            ...r.concurrent.records[0],
            openedAtMs: "soon",
          });
        }),
      ),
    ).toBeNull();
  });

  it("rejects a PR with a bad count", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => (at(at(rec, "change"), "pr")["additions"] = "120")),
      ),
    ).toBeNull();
  });

  it("rejects freshness without rows", () => {
    expect(
      parseIncidentResponseBody(withRecord((rec) => delete at(rec, "freshness")["rows"])),
    ).toBeNull();
  });

  it("rejects gaps that gapNotesFrom rejects", () => {
    expect(
      parseIncidentResponseBody(
        withRecord((rec) => (rec["gaps"] = [{ category: "nope", detail: "d" }])),
      ),
    ).toBeNull();
    expect(parseIncidentResponseBody(withRecord((rec) => (rec["gaps"] = "x")))).toBeNull();
  });
});

describe("parseIncidentView", () => {
  it("rebuilds a valid view into a fresh, equal object", () => {
    const view = parseIncidentResponseBody(INCIDENT_RESPONSE);
    const again = parseIncidentView(view);
    expect(again).toEqual(view);
    expect(again).not.toBe(view);
    expect(again?.freshness).not.toBe(view?.freshness);
    expect(again?.freshness.rows[0]).not.toBe(view?.freshness.rows[0]);
  });

  it("rejects the raw envelope", () => {
    expect(parseIncidentView(INCIDENT_RESPONSE)).toBeNull();
  });

  it("is as strict as the HTTP parser", () => {
    const view = JSON.parse(JSON.stringify(EXPECTED_VIEW)) as Json;
    expect(parseIncidentView(view)).toEqual(EXPECTED_VIEW);
    at(view, "binding")["unboundReason"] = "other";
    expect(parseIncidentView(view)).toBeNull();
    expect(parseIncidentView(null)).toBeNull();
    expect(parseIncidentView({ ...EXPECTED_VIEW, status: "paused" })).toBeNull();
  });
});

describe("isIncidentMissReason", () => {
  it("accepts the four miss reasons and nothing else", () => {
    expect(INCIDENT_MISS_REASONS).toEqual([
      "not_indexed",
      "unresolvable_url",
      "not_a_trigger",
      "not_assembled",
    ]);
    for (const reason of INCIDENT_MISS_REASONS) {
      expect(isIncidentMissReason(reason)).toBe(true);
    }
    expect(isIncidentMissReason("ambiguous")).toBe(false);
    expect(isIncidentMissReason(1)).toBe(false);
  });
});
