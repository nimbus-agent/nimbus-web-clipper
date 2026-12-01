// src/shared/resource-ref.ts
// The one place a selected resource id is cleaned up and judged, before the
// `janitor` lane sends it. Pure, so both sides of the message boundary use it:
// the panel and palette refuse an id locally (where the copy belongs), and
// `messages.ts`'s guard rejects anything not already in exactly this form.
//
// Source of truth: Nimbus `packages/gateway/src/federation/resource-probe.ts`
// (`MIN_RESOURCE_REF_LEN`, `RESOURCE_REF_RE`). The gateway itself rejects only
// an EMPTY ref over HTTP; a short or bad-character one is accepted and settles as
// a gap. Checking here saves that round trip and says what is wrong where the
// user is. The upper bound is this client's own: the ref is part of the run cache
// key (`agent-run-store.ts`), and no real resource id is longer.

/** The gateway's minimum, so a selection the probe would refuse is never sent. */
export const MIN_RESOURCE_REF_LEN = 4;
/** This client's bound: the ref keys a cached run. Real ARNs fit. */
export const MAX_RESOURCE_REF_LEN = 512;
/** The gateway's character rule: letters, digits and `_ : . - /`, nothing else. */
export const RESOURCE_REF_RE = /^[A-Za-z0-9_:./-]+$/;

export type ResourceRefRefusal = "empty" | "too_short" | "bad_chars" | "too_long";

export type ResourceRefCheck =
  | { readonly ok: true; readonly ref: string }
  | { readonly ok: false; readonly reason: ResourceRefRefusal };

/** Why a selection will not be sent — rendered by the lane, and as the palette row's hint. */
export const RESOURCE_REFUSALS: Record<ResourceRefRefusal, string> = {
  empty: "Select a resource id — at least 4 characters.",
  too_short: "Select a resource id — at least 4 characters.",
  bad_chars: "That isn't a resource id — letters, digits and _ : . - / only.",
  too_long: "That's longer than any resource id — select just the id.",
};

/**
 * Clean a raw selection into the ref this client will send, or say why it will
 * not. Surrounding whitespace is trimmed, as the gateway trims; anything else
 * outside the character rule — internal whitespace included — is refused, never
 * stripped, because a silently edited id is an answer about a resource the user
 * never selected. Idempotent, so the message guard can demand normalised input.
 */
export function normaliseResourceRef(raw: string): ResourceRefCheck {
  const ref = raw.trim();
  if (ref === "") {
    return { ok: false, reason: "empty" };
  }
  if (ref.length > MAX_RESOURCE_REF_LEN) {
    return { ok: false, reason: "too_long" };
  }
  if (!RESOURCE_REF_RE.test(ref)) {
    return { ok: false, reason: "bad_chars" };
  }
  if (ref.length < MIN_RESOURCE_REF_LEN) {
    return { ok: false, reason: "too_short" };
  }
  return { ok: true, ref };
}

/** A ref exactly as `normaliseResourceRef` would leave it — the message guard's test. */
export function isNormalisedResourceRef(v: unknown): v is string {
  if (typeof v !== "string") {
    return false;
  }
  const check = normaliseResourceRef(v);
  return check.ok && check.ref === v;
}
