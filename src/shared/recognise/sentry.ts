import { isNumber, type Match, type ProductRule } from "./rule.ts";

/**
 * A Sentry issue page, in the two shapes Sentry's own code mints for it.
 *
 * The issue's `permalink` — the URL the gateway's Sentry connector stores as the
 * item's `canonical_url` — is `Group.get_absolute_url()`: the path
 * `/organizations/<org>/issues/<id>/`, which `organization_absolute_url` rewrites
 * to `/issues/<id>/` on the org's own `https://<org>.sentry.io` when customer
 * domains are on (always, on sentry.io). A self-hosted install keeps the
 * `/organizations/<org>/` form. Both shapes are accepted on either kind of host:
 * the matcher sees segments, not the host, and each shape is a real issue page
 * wherever it appears.
 *
 * `<id>` is the group's integer primary key, so it must be all digits. That is
 * what refuses every non-issue child of `issues/` (`errors-outages/`, `views/5/`,
 * `searches/3/`, `feedback/`, `alerts/…`), and a short id (`WEB-1A`), which is
 * never the permalink and so could never resolve.
 *
 * The match CONSUMES the sub-path. `matchedPath` is everything matched —
 * `events/<eventId>/<tab>/` included — while `path` is the issue root, so the
 * resolveUrl `recognise()` builds is the issue root plus the original query
 * string. Unlike GitHub's `/pull/482/files`, the sub-path is not left for the
 * gateway ladder to trim: a legacy drawer path is four segments deep, one past
 * the ladder's three-segment bound, and the event id is page state the gateway
 * has no use for. The query string still goes, for the ladder's query-stripped
 * rung, as on every other product.
 */
function match(s: readonly string[]): Match | null {
  let issueAt = -1;
  if (s[0] === "issues") {
    issueAt = 0;
  } else if (s[0] === "organizations" && s[2] === "issues") {
    issueAt = 2;
  }
  if (issueAt < 0) {
    return null;
  }
  const id = s[issueAt + 1];
  if (id === undefined || !isNumber(id)) {
    return null;
  }
  const path = `/${s.slice(0, issueAt + 2).join("/")}`;
  return { kind: "issue", ref: id, path, matchedPath: `/${s.join("/")}` };
}

export const sentryRule: ProductRule = {
  product: "sentry",
  serviceId: "sentry",
  name: "Sentry",
  hosts: [
    {
      kind: "suffix",
      // Every sentry.io organization is its own subdomain (`acme.sentry.io`).
      // The apex is NOT a built-in origin: sentry.io redirects every org-scoped
      // page to the org's subdomain, so the legacy
      // `sentry.io/organizations/<org>/issues/<id>/` is never where a tab settles,
      // and its URL could never resolve to the stored permalink anyway.
      suffix: ".sentry.io",
      pattern: "https://*.sentry.io/*",
      // An org URL is `SENTRY_ORGANIZATION_BASE_HOSTNAME` with its one `{slug}`
      // placeholder filled (`_generate_organization_hostname`,
      // `src/sentry/organizations/absolute_url.py`): exactly one label. Sentry's
      // relay hosts (`o<n>.ingest.us.sentry.io`) are deeper, and so is anything
      // nested under a vendor host this list names.
      singleLabelTenant: true,
      /**
       * Sentry's `RESERVED_ORGANIZATION_SLUGS` (`src/sentry/constants.py`, read at
       * getsentry/sentry commit 67f8b59, 2026-12-15): names no organization may
       * take, so a `*.sentry.io` host whose leftmost label is one of them is
       * Sentry's own and never a tenant. Plus `status` — Sentry's status page,
       * `status.sentry.io`, which is not on that list.
       *
       * No `minTenantLabelLength`: Sentry documents no minimum, and the reserved
       * list itself carries one-letter `a`, so a short slug is not impossible.
       * Adding a name here is the only remedy when another vendor host is found.
       */
      excludedLabels: [
        "404",
        "500",
        "_admin",
        "_static",
        "a",
        "about",
        "accept",
        "access",
        "account",
        "accountspayable",
        "acl",
        "admin",
        "agent-handoff",
        "answers",
        "ap",
        "api",
        "app",
        "at",
        "au1",
        "auth",
        "authentication",
        "avatar",
        "billing",
        "blog",
        "bounce",
        "branding",
        "careers",
        "client",
        "clients",
        "community",
        "contact",
        "corp",
        "customers",
        "de",
        "de2",
        "debug",
        "devinfra",
        "docs",
        "email",
        "enterprise",
        "eu",
        "events",
        "expenses",
        "ext",
        "extension",
        "extensions",
        "features",
        "finance",
        "for",
        "forum",
        "from",
        "get-cli",
        "github-deployment-gate",
        "go",
        "guide",
        "healthcheck",
        "help",
        "ingest",
        "ingest-beta",
        "integration-platform",
        "integrations",
        "invoice",
        "invoices",
        "ja",
        "jobs",
        "legal",
        "live",
        "login",
        "logout",
        "lp",
        "mail",
        "manage",
        "marketing",
        "md",
        "my",
        "onboarding",
        "open",
        "organization-avatar",
        "organizations",
        "out",
        "payment",
        "payments",
        "platforms",
        "plugins",
        "policy",
        "pricing",
        "privacy",
        "project-avatar",
        "projects",
        "receipt",
        "receipts",
        "referrals",
        "register",
        "remote",
        "resources",
        "rollback",
        "s4s",
        "s4s1",
        "s4s2",
        "s4s3",
        "s4s4",
        "s4s5",
        "sa1",
        "sales",
        "security",
        "securityportal",
        "sentry-apps",
        "services",
        "settings",
        "signup",
        "solutions",
        "sponsorship",
        "ssh",
        "sso",
        "staff",
        "status",
        "subscribe",
        "support",
        "swag",
        "syntax",
        "syntaxfm",
        "team-avatar",
        "teams",
        "terms",
        "thanks",
        "themonitor",
        "trust",
        "us",
        "us2",
        "vs",
        "welcome",
        "www",
        "www2",
      ],
    },
  ],
  corpus: "Sentry issues",
  // Sentry ships a self-hosted edition, and the gateway's connector takes a `url`
  // secret for one. Its issue pages keep the `/organizations/<org>/` form.
  selfHostable: true,
  // An issue is one of the gateway's incident-record trigger types
  // (`sentry` / `error_issue`, upstream `incident/trigger-sources.ts`).
  incidentRecordKind: "issue",
  match,
};
