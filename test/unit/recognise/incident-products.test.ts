// PagerDuty, Sentry and Monte Carlo pages, and which have an incident record.

import { describe, expect, it } from "vitest";
import {
  hasIncidentRecord,
  recognise,
  sameItem,
  surfaceLine,
} from "../../../src/shared/recognise/index.ts";
import type { ConfiguredOrigin } from "../../../src/shared/types.ts";
import { expectItem, NONE } from "./expect-item.ts";

describe("PagerDuty", () => {
  it("recognises an incident", () => {
    expectItem("https://acmeco.pagerduty.com/incidents/PT4KHLK", NONE, {
      product: "pagerduty",
      kind: "incident",
      ref: "PT4KHLK",
      resolveUrl: "https://acmeco.pagerduty.com/incidents/PT4KHLK",
    });
  });

  it("recognises an EU-region tenant", () => {
    // EU accounts are `<sub>.eu.pagerduty.com` (PagerDuty Support, "Service
    // Regions"). The suffix covers them and the leftmost label is still the
    // tenant, so nothing special is needed — but it is pinned because a future
    // tightening of the host rule could quietly drop a whole region.
    expectItem("https://acmeco.eu.pagerduty.com/incidents/PT4KHLK", NONE, {
      product: "pagerduty",
      kind: "incident",
      ref: "PT4KHLK",
      resolveUrl: "https://acmeco.eu.pagerduty.com/incidents/PT4KHLK",
    });
  });

  it("recognises the incidents dashboard", () => {
    const r = recognise("https://acmeco.pagerduty.com/incidents", NONE);
    expect(r.ok && r.kind).toBe("home");
    expect(r.ok && r.product).toBe("pagerduty");
  });

  it("labels an incident an incident and offers it no lane", () => {
    const r = recognise("https://acmeco.pagerduty.com/incidents/PT4KHLK", NONE);
    expect(r.ok && r.label).toBe("PagerDuty incident");
  });

  it("does not claim PagerDuty's own status page — the slice-3 defect in suffix form", () => {
    // Each of these is a host PagerDuty publishes for ITSELF, and each matches
    // the `.pagerduty.com` suffix, so a specific path is necessary and NOT
    // sufficient — the host has to be constrained too. This is the exact shape of
    // the linear.app/docs/inbox defect: a host being right does not make the page
    // the product's own.
    //
    // What this pins is the HOST-RESOLUTION refusal, which is the whole defence:
    // the reason is `unknown-host`, not `unrecognised-path`, because
    // `excludedLabels` (and `minTenantLabelLength`, which is what refuses `www`)
    // is checked in `suffixEntry` before any matcher sees the path. So one entry
    // covers the item arm and the dashboard arm at once, rather than each matcher
    // having to remember it — and nothing downstream re-checks it, so an id shape
    // is not a backstop here.
    //
    // `status.pagerduty.com` is PagerDuty's own status-page product, NOT an
    // Atlassian Statuspage (`/api/v2/summary.json` is a 404 there) and its
    // incident routes are `/incident_details/:id`; every path on it answers 200
    // from one SPA shell, so a fetch against it proves nothing either way. The
    // `/incidents/<id>` URL below is kept as an adversarial input rather than as
    // a claim that the page exists.
    for (const url of [
      "https://status.pagerduty.com/incidents",
      "https://status.pagerduty.com/incidents/hbjm8pfyzs7q",
      "https://status.pagerduty.com/",
      "https://www.pagerduty.com/incidents",
      "https://support.pagerduty.com/incidents",
      "https://developer.pagerduty.com/incidents",
      "https://community.pagerduty.com/incidents",
      "https://response.pagerduty.com/incidents",
    ]) {
      expect(recognise(url, NONE), url).toEqual({ ok: false, reason: "unknown-host" });
    }
  });

  it("declines a lower-case id even on a genuine tenant host", () => {
    // NOT a backstop for the denylist — PagerDuty's own status page mints
    // upper-case `P`-prefixed ids (`PV31RQ5`), the same shape as a tenant's, so
    // the id pattern would let a missed vendor host straight through. What it
    // buys is narrowness on a host that IS a tenant: a segment under
    // `/incidents/` that is not an id shape at all must not become an incident
    // header. Every documented PagerDuty id is upper-case alphanumeric.
    expect(recognise("https://acmeco.pagerduty.com/incidents/hbjm8pfyzs7q", NONE)).toEqual({
      ok: false,
      reason: "unrecognised-path",
    });
  });

  it("refuses a label too short to be an account, without it being listed", () => {
    // PagerDuty Support's "Account Subdomains": "There is a minimum of five
    // characters for PagerDuty subdomains." `app.pagerduty.com` is PagerDuty's
    // DOCUMENTED login host and `go.pagerduty.com` a live first-party redirector;
    // neither appears in `excludedLabels`, and neither has to, because
    // `minTenantLabelLength` refuses every leftmost label under five characters.
    // That is the half of the guard that covers hosts nobody has enumerated.
    //
    // `unknown-host` again, for the same reason as the denylist above: the check
    // is at host resolution, before the matcher.
    for (const url of [
      "https://app.pagerduty.com/incidents",
      "https://app.pagerduty.com/incidents/PT4KHLK",
      "https://go.pagerduty.com/incidents",
      "https://api.pagerduty.com/incidents",
      "https://help.pagerduty.com/incidents",
    ]) {
      expect(recognise(url, NONE), url).toEqual({ ok: false, reason: "unknown-host" });
    }
  });

  it("still recognises a tenant of exactly the documented minimum length", () => {
    // The floor is five, so a five-character account is a real customer and must
    // survive the rule that removes `app` and `go`. Pinned because an off-by-one
    // here silences every shortest-possible tenant with no other symptom.
    expectItem("https://acmes.pagerduty.com/incidents/PT4KHLK", NONE, {
      product: "pagerduty",
      kind: "incident",
      ref: "PT4KHLK",
      resolveUrl: "https://acmes.pagerduty.com/incidents/PT4KHLK",
    });
  });

  it("declines paths it does not model, and the apex", () => {
    for (const url of [
      "https://acmeco.pagerduty.com/service-directory",
      "https://acmeco.pagerduty.com/incidents/new",
      "https://acmeco.pagerduty.com/",
    ]) {
      expect(recognise(url, NONE), url).toEqual({ ok: false, reason: "unrecognised-path" });
    }
    // The apex is not a tenant. `endsWith(".pagerduty.com")` is false for it.
    expect(recognise("https://pagerduty.com/incidents/PT4KHLK", NONE)).toEqual({
      ok: false,
      reason: "unknown-host",
    });
  });
});

describe("Sentry", () => {
  // Shapes from Sentry's own code (spec: Sentry issue pages, N8.7): an issue's
  // `permalink` is `https://<org>.sentry.io/issues/<id>/` on sentry.io and
  // `<url-prefix>/organizations/<org>/issues/<id>/` on a self-hosted install.
  const SELF: readonly ConfiguredOrigin[] = [
    { origin: "https://sentry.corp.example", product: "sentry" },
  ];
  const PREFIXED: readonly ConfiguredOrigin[] = [
    { origin: "https://corp.example/sentry", product: "sentry" },
  ];

  it("recognises a sentry.io issue as an issue, keyed by its numeric id", () => {
    expectItem("https://acme.sentry.io/issues/4711/", NONE, {
      product: "sentry",
      kind: "issue",
      ref: "4711",
      resolveUrl: "https://acme.sentry.io/issues/4711/",
    });
    const r = recognise("https://acme.sentry.io/issues/4711/", NONE);
    expect(r.ok && r.label).toBe("Sentry issue");
  });

  it.each([
    ["the events tab", "https://acme.sentry.io/issues/4711/events/", ""],
    ["one event", "https://acme.sentry.io/issues/4711/events/abc123/", ""],
    [
      "a tab under one event, with a query",
      "https://acme.sentry.io/issues/4711/events/abc123/replays/?project=1",
      "?project=1",
    ],
    [
      "a legacy four-segment drawer path",
      "https://acme.sentry.io/issues/4711/events/abc/tags/browser/",
      "",
    ],
    [
      "the root with a drawer query",
      "https://acme.sentry.io/issues/4711/?drawer=activity",
      "?drawer=activity",
    ],
  ])("sends the issue root for %s, keeping only the query", (_name, url, query) => {
    expectItem(url, NONE, {
      product: "sentry",
      kind: "issue",
      ref: "4711",
      resolveUrl: `https://acme.sentry.io/issues/4711/${query}`,
    });
  });

  it.each([
    [
      "no trailing slash",
      "https://acme.sentry.io/issues/4711",
      "https://acme.sentry.io/issues/4711",
    ],
    [
      "an event with no trailing slash and a query",
      "https://acme.sentry.io/issues/4711/events/abc?project=1",
      "https://acme.sentry.io/issues/4711?project=1",
    ],
  ])("handles %s", (_name, url, resolveUrl) => {
    expectItem(url, NONE, { product: "sentry", kind: "issue", ref: "4711", resolveUrl });
  });

  it("an address not in normal form still sends only the issue root, never the event id", () => {
    const r = recognise("https://acme.sentry.io/issues//4711/events/abc123/?project=1", NONE);
    expect(r.ok && r.resolveUrl).toBe("https://acme.sentry.io/issues/4711?project=1");
  });

  it("recognises a self-hosted issue under /organizations/<org>/", () => {
    expectItem("https://sentry.corp.example/organizations/acme/issues/4711/", SELF, {
      product: "sentry",
      kind: "issue",
      ref: "4711",
      resolveUrl: "https://sentry.corp.example/organizations/acme/issues/4711/",
    });
    expectItem("https://sentry.corp.example/organizations/acme/issues/4711/events/x/", SELF, {
      product: "sentry",
      kind: "issue",
      ref: "4711",
      resolveUrl: "https://sentry.corp.example/organizations/acme/issues/4711/",
    });
  });

  it("keeps a self-hosted instance's path prefix in the resolveUrl", () => {
    expectItem("https://corp.example/sentry/organizations/acme/issues/4711/events/", PREFIXED, {
      product: "sentry",
      kind: "issue",
      ref: "4711",
      resolveUrl: "https://corp.example/sentry/organizations/acme/issues/4711/",
    });
  });

  it.each([
    "https://acme.sentry.io/",
    "https://acme.sentry.io/issues/",
    "https://acme.sentry.io/issues/WEB-1A/",
    "https://acme.sentry.io/issues/errors-outages/",
    "https://acme.sentry.io/issues/views/5/",
    "https://acme.sentry.io/issues/searches/3/",
    "https://acme.sentry.io/issues/feedback/",
    "https://acme.sentry.io/issues/alerts/rules/",
    "https://acme.sentry.io/discover/homepage/",
    "https://acme.sentry.io/performance/",
    "https://acme.sentry.io/alerts/rules/",
    "https://acme.sentry.io/projects/web/",
    "https://acme.sentry.io/settings/projects/",
    "https://acme.sentry.io/organizations/acme/issues/",
    "https://acme.sentry.io/organizations/acme/projects/4711/",
    "https://acme.sentry.io/organizations//issues/4711/",
  ])("%s is not an issue page", (url) => {
    expect(recognise(url, NONE)).toEqual({ ok: false, reason: "unrecognised-path" });
  });

  it.each([
    // The apex redirects every org-scoped page to the org's subdomain, so the
    // legacy shape is never where a tab settles — and could never resolve.
    "https://sentry.io/organizations/acme/issues/4711/",
    "https://sentry.io/issues/4711/",
    // Reserved organization slugs (Sentry's RESERVED_ORGANIZATION_SLUGS) and
    // its status page are Sentry's own hosts, never a tenant.
    "https://www.sentry.io/issues/4711/",
    "https://docs.sentry.io/issues/4711/",
    "https://blog.sentry.io/issues/4711/",
    "https://us.sentry.io/issues/4711/",
    "https://de.sentry.io/issues/4711/",
    "https://ingest.sentry.io/issues/4711/",
    "https://status.sentry.io/issues/4711/",
    // More than one label before the suffix. Sentry's org URL template has a
    // `{slug}` placeholder and nothing else, so a tenant is exactly one label;
    // its relay hosts (`o<n>.ingest.us.sentry.io`) and anything nested under a
    // vendor host are deeper.
    "https://o12345.ingest.us.sentry.io/issues/4711/",
    "https://o12345.ingest.sentry.io/issues/4711/",
    "https://foo.docs.sentry.io/issues/4711/",
    "https://acme.de.sentry.io/issues/4711/",
    // Lookalikes.
    "https://sentry.io.evil.com/issues/4711/",
    "https://acme.sentry.io.evil.com/issues/4711/",
    "https://evilsentry.io/issues/4711/",
  ])("%s is not a Sentry tenant", (url) => {
    expect(recognise(url, NONE)).toEqual({ ok: false, reason: "unknown-host" });
  });

  it("sees two pages of one issue as the same item", () => {
    expect(
      sameItem(
        recognise("https://acme.sentry.io/issues/4711/", NONE),
        recognise("https://acme.sentry.io/issues/4711/events/abc/", NONE),
      ),
    ).toBe(true);
  });
});

describe("a built-in suffix host is matched by suffix, not by origin", () => {
  it("recognises any Jira Cloud tenant", () => {
    expectItem("https://acme.atlassian.net/browse/ABC-1", NONE, {
      product: "jira",
      kind: "issue",
      ref: "ABC-1",
      resolveUrl: "https://acme.atlassian.net/browse/ABC-1",
    });
  });

  it("does not recognise a lookalike host that merely contains the suffix", () => {
    expect(recognise("https://atlassian.net.evil.example/browse/ABC-1", NONE).ok).toBe(false);
    // The dotless-suffix trap, pinned from the outside: if a future rule declared
    // `"atlassian.net"` instead of `".atlassian.net"`, this host would match.
    expect(recognise("https://evilatlassian.net/browse/ABC-1", NONE).ok).toBe(false);
  });

  it("does not recognise the apex domain as a tenant", () => {
    // `atlassian.net` itself is not somebody's Jira. Subdomains only.
    expect(recognise("https://atlassian.net/browse/ABC-1", NONE).ok).toBe(false);
  });

  it("does not treat `www` on a tenant host as a vendor subdomain", () => {
    // Verified 2026-08-28: www.atlassian.net is a REAL Jira Cloud site — it 302s
    // to id.atlassian.com carrying a live site ARI. It is the reason
    // `excludedLabels` lives on the rule that needs it instead of being one
    // shared list applied to every suffix host: a shared list containing "www"
    // would make Jira stop recognising a real customer.
    expectItem("https://www.atlassian.net/browse/ENG-1", NONE, {
      product: "jira",
      kind: "issue",
      ref: "ENG-1",
      resolveUrl: "https://www.atlassian.net/browse/ENG-1",
    });
  });
});

describe("Monte Carlo", () => {
  // The page shape Monte Carlo documents (webhook payloads, data exports) and the
  // gateway stores since v12.9.0: `https://getmontecarlo.com/alerts/<uuid>`,
  // lower-case, no query (spec: Monte Carlo alert pages, N8.8).
  const UUID = "f83867b6-8f25-428b-807c-08518f63384c";
  const UPPER = UUID.toUpperCase();
  const PAGE = `https://getmontecarlo.com/alerts/${UUID}`;

  it("recognises an alert page as an issue, labelled as Monte Carlo names it", () => {
    expectItem(PAGE, NONE, { product: "montecarlo", kind: "issue", ref: UUID, resolveUrl: PAGE });
    const r = recognise(PAGE, NONE);
    expect(r.ok && r.label).toBe("Monte Carlo alert");
    expect(surfaceLine(r)).toBe(`Monte Carlo alert · ${UUID}`);
  });

  it.each([
    ["the webhook's tracking query", `${PAGE}?utm_source=webhook`, `${PAGE}?utm_source=webhook`],
    ["a trailing slash", `${PAGE}/`, `${PAGE}/`],
    ["an event query", `${PAGE}?event=0c8e06aa`, `${PAGE}?event=0c8e06aa`],
    [
      "an upper-case id, lower-cased because the ladder is case-sensitive",
      `https://getmontecarlo.com/alerts/${UPPER}?utm_source=webhook`,
      `${PAGE}?utm_source=webhook`,
    ],
    [
      "a mixed-case id",
      "https://getmontecarlo.com/alerts/F83867b6-8F25-428b-807C-08518f63384C",
      PAGE,
    ],
    ["a fragment, left for the gateway to drop", `${PAGE}#tab`, `${PAGE}#tab`],
    ["a sub-path, consumed", `${PAGE}/details`, PAGE],
    ["a sub-path with no trailing slash and a query", `${PAGE}/x/y?event=e`, `${PAGE}?event=e`],
    ["a deep sub-path with a query", `${PAGE}/a/b/c/d/?event=e`, `${PAGE}/?event=e`],
    [
      "an upper-case id under a sub-path",
      `https://getmontecarlo.com/alerts/${UPPER}/details?utm_source=webhook`,
      `${PAGE}?utm_source=webhook`,
    ],
    [
      "an address not in normal form, with a sub-path",
      `https://getmontecarlo.com/alerts//${UPPER}/details?x=1`,
      `${PAGE}?x=1`,
    ],
  ])("sends the alert root for %s", (_name, url, resolveUrl) => {
    expectItem(url, NONE, { product: "montecarlo", kind: "issue", ref: UUID, resolveUrl });
  });

  it("sees two spellings and a sub-page of one alert as the same item", () => {
    const a = recognise(PAGE, NONE);
    expect(sameItem(a, recognise(`https://getmontecarlo.com/alerts/${UPPER}`, NONE))).toBe(true);
    expect(sameItem(a, recognise(`${PAGE}/details`, NONE))).toBe(true);
  });

  it.each([
    "https://getmontecarlo.com/",
    "https://getmontecarlo.com/alerts",
    "https://getmontecarlo.com/alerts/",
    "https://getmontecarlo.com/alerts/new",
    "https://getmontecarlo.com/alerts/1234",
    "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c",
    "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384g",
    "https://getmontecarlo.com/alerts/f83867b68f25428b807c08518f63384c",
    `https://getmontecarlo.com/alerts/${UUID}a`,
    `https://getmontecarlo.com/alerts/0${UUID}`,
    `https://getmontecarlo.com/Alerts/${UUID}`,
    `https://getmontecarlo.com/incidents/${UUID}`,
    `https://getmontecarlo.com/monitors/${UUID}`,
    "https://getmontecarlo.com/settings/notifications",
  ])("%s is not an alert page", (url) => {
    expect(recognise(url, NONE)).toEqual({ ok: false, reason: "unrecognised-path" });
  });

  it.each([
    // Only the documented host: no subdomain, no other scheme, no port.
    `http://getmontecarlo.com/alerts/${UUID}`,
    `https://www.getmontecarlo.com/alerts/${UUID}`,
    `https://app.getmontecarlo.com/alerts/${UUID}`,
    `https://eu.getmontecarlo.com/alerts/${UUID}`,
    `https://getmontecarlo.com:8443/alerts/${UUID}`,
    // Lookalikes.
    `https://getmontecarlo.com.evil.com/alerts/${UUID}`,
    `https://evilgetmontecarlo.com/alerts/${UUID}`,
    `https://getmontecarlo.co/alerts/${UUID}`,
  ])("%s is not Monte Carlo", (url) => {
    expect(recognise(url, NONE)).toEqual({ ok: false, reason: "unknown-host" });
  });
});

describe("hasIncidentRecord — the pages the gateway builds an incident record for", () => {
  const SELF: readonly ConfiguredOrigin[] = [
    { origin: "https://sentry.corp.example", product: "sentry" },
  ];

  it.each([
    ["a PagerDuty incident", "https://acmeco.pagerduty.com/incidents/PT4KHLK", NONE],
    ["a sentry.io issue", "https://acme.sentry.io/issues/4711/", NONE],
    [
      "a Monte Carlo alert",
      "https://getmontecarlo.com/alerts/f83867b6-8f25-428b-807c-08518f63384c",
      NONE,
    ],
    [
      "a self-hosted Sentry issue",
      "https://sentry.corp.example/organizations/acme/issues/4711/",
      SELF,
    ],
  ])("%s has one", (_name, url, origins) => {
    expect(hasIncidentRecord(recognise(url, origins))).toBe(true);
  });

  it.each([
    ["the PagerDuty incidents dashboard", "https://acmeco.pagerduty.com/incidents"],
    ["a Jira issue", "https://acme.atlassian.net/browse/ABC-1"],
    ["a Linear issue", "https://linear.app/acme/issue/ENG-123/fix-the-thing"],
    ["a GitHub PR", "https://github.com/acme/web/pull/482"],
    ["the Monte Carlo alerts list", "https://getmontecarlo.com/alerts"],
    ["an unrecognised page", "https://example.com/"],
  ])("%s has none", (_name, url) => {
    expect(hasIncidentRecord(recognise(url, NONE))).toBe(false);
  });
});
