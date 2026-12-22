/** What a page is recognised as: the product, the surface and the configured origins. */

/**
 * Every product whose pages the client can recognise, as data.
 *
 * The array is the source and `Product` is derived from it, not the other way
 * round: `origins.ts` needs the ids at RUNTIME to validate a stored entry, and a
 * hand-written second copy of a union is the drift this slice exists to delete.
 * Keep it `as const` — widening to `string[]` silently widens `Product` to
 * `string` and every `Record<Product, …>` exhaustiveness check with it.
 */
export const PRODUCT_IDS = [
  "bitbucket",
  "circleci",
  "confluence",
  "github",
  "gitlab",
  "jenkins",
  "jira",
  "linear",
  "montecarlo",
  "pagerduty",
  "sentry",
] as const;

/** A product whose pages the client can recognise. */
export type Product = (typeof PRODUCT_IDS)[number];

/**
 * What kind of item a recognised page is.
 *
 * `home` is the odd one out and deliberately so: it is a page the recogniser
 * knows and that has NO indexed item — a product's own dashboard. It exists
 * because the service-scoped agents (`catchup`/`decisions`/`ownership`) answer
 * about a whole connector, so they need a page whose scope matches that answer.
 * See LANE_RULES below.
 *
 * `doc` carries NO lane at all — `LANE_RULES` names it nowhere, so
 * `laneBelongsOnSurface` is false for every lane on it. That is the design, not an
 * omission: a Confluence page has no graph entity for an item lane to answer from
 * (upstream F8), so it gets the header, freshness, Related and the `glossary` term
 * lane and nothing else. An `incident` used to be in the same position and is not
 * any more: a PagerDuty incident is an indexed item with a graph entity, so it
 * carries the three item lanes — and `oncall`, the one lane that is incident-only.
 *
 * Keep this `as const` and keep `SurfaceKind` derived from it. A hand-written
 * second copy of the union is what let `lane-rules.test.ts` hold an incomplete
 * `ALL_KINDS` list that still typechecked — the same drift `PRODUCT_IDS` exists
 * to prevent one union over.
 */
export const SURFACE_KINDS = ["pr", "build", "issue", "home", "doc", "incident", "file"] as const;

export type SurfaceKind = (typeof SURFACE_KINDS)[number];

/**
 * An origin whose pages may be recognised, declared by the user (or built in for
 * the SaaS hosts). `origin` is scheme + host [+ port] plus an OPTIONAL path
 * prefix — "https://bitbucket.org" or "https://corp.example/jenkins" — because
 * self-hosted instances commonly sit behind a reverse proxy on a sub-path.
 *
 * NOTE: this is a PAGE origin, unrelated to the loopback gateway origin validated
 * by shared/gateway.ts. The two must never share a validator.
 */
export interface ConfiguredOrigin {
  readonly origin: string;
  readonly product: Product;
}

/**
 * What a targeted fetch is ABOUT — the three facts a user needs before agreeing
 * to have the gateway reach out on their behalf. Assembled by the panel from the
 * recognition it already holds; no new gateway read.
 */
export interface FetchTarget {
  readonly product: Product;
  readonly surface: SurfaceKind;
  readonly url: string;
}

/** The result of classifying a page URL. Resolution is at most one item. */
export type Recognition =
  | {
      readonly ok: true;
      readonly product: Product;
      readonly kind: SurfaceKind;
      /** Human header text, e.g. "Bitbucket PR". */
      readonly label: string;
      /** Short identity for the header, e.g. "acme/web #482". */
      readonly ref: string;
      /**
       * The URL sent to the gateway as the resolution key: the address-bar URL with
       * identity normalisation only. The gateway owns canonicalisation — see
       * shared/recognise/index.ts.
       */
      readonly resolveUrl: string;
      /**
       * The forge coordinate, on a `file` recognition only — carried through from
       * `Match.forgeFile` rather than re-derived, because the three forges spell the
       * same coordinate differently and deriving it twice is the drift the registry
       * exists to prevent.
       *
       * `refAndPath` is ref and path STILL JOINED. A branch name may contain slashes,
       * so splitting it here would need the repository's branch list — a forge API call
       * this client must never make. The gateway holds the file list and splits there.
       */
      readonly forgeFile?: { readonly repo: string; readonly refAndPath: string };
      /** The repo-level service-binding key (C10), on `pr`/`build` only — see `Match.scope`. */
      readonly scope?: string;
      /**
       * The matched `ConfiguredOrigin.origin` — scheme + host [+ port] plus any
       * path prefix, e.g. `https://corp.example/jenkins`. ALWAYS set by
       * `recognise()`: it is what disambiguates two self-hosted instances of one
       * product (two Jenkins, two Bitbucket Servers) that `upsertOrigin` dedupes
       * by origin, not by product, so both are a supported configuration at once.
       * Without this, a binding keyed on `(product, scope)` alone would answer a
       * page on ONE instance with a verdict computed for the OTHER.
       *
       * Typed optional only so the many `Recognition` literals across the unit
       * tests need not carry an origin irrelevant to what they assert — the same
       * treatment `scope` and `forgeFile` already get above. Never derive this
       * from `resolveUrl` instead: `new URL(x).origin` drops the path prefix, and
       * two products can share a host with different prefixes (Jira and
       * Confluence do exactly this).
       */
      readonly origin?: string;
    }
  | { readonly ok: false; readonly reason: "unknown-host" | "unrecognised-path" };
