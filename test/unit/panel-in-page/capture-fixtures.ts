// The page read, preview and resolve answers the capture flow is driven with.

export const CAPTURE = {
  url: "https://wiki.example.com/runbook",
  title: "Runbook",
  mode: "article" as const,
  body: "Some readable body text.",
  readableFound: true,
};

export const PREVIEW = {
  fields: [
    { label: "Title", value: "Runbook" },
    { label: "URL", value: "https://wiki.example.com/runbook" },
    { label: "Mode", value: "article" },
    { label: "Tags", value: "none" },
  ],
  excerpt: "Some readable body text.",
  bodyLength: 24,
  truncated: false,
};

// A recognised-but-unfetchable page — offers capture the same as an
// unrecognised one (`offersCapture`), but keeps a surface line, which is
// what the second resolve entry below relies on to reach the `found`/
// `captured` branch of `headerFrom` (an unrecognised `recognition` never
// gets that far — see the `headerFrom` gap test in header.test.ts).
export const UNFETCHABLE_MISS = {
  kind: "resolve",
  ok: true,
  recognition: {
    ok: true,
    product: "github",
    kind: "pr",
    label: "GitHub PR",
    ref: "acme/web #1",
    resolveUrl: "https://github.com/acme/web/pull/1",
  },
  outcome: { kind: "not-indexed", fetchable: false },
};

export const CAPTURED_RESOLVE = {
  kind: "resolve",
  ok: true,
  recognition: UNFETCHABLE_MISS.recognition,
  outcome: {
    kind: "found",
    matchKind: "exact",
    item: {
      id: "nimbus:clip:1",
      service: "nimbus",
      type: "web_clip",
      title: "Runbook",
      url: "https://wiki.example.com/runbook",
      modifiedAt: 1_700_000_000_000,
    },
  },
};

// A genuinely unrecognised page — `handleResolve` never RESOLVES one (its own
// `!recognition.ok` short-circuit; paired, it reads only the agent roster), so a
// re-resolve of this exact response is what a real re-resolve after capturing
// here would actually return: the SAME miss, forever. See FIX 2 in capture.test.ts.
export const UNRECOGNISED_RESOLVE = {
  kind: "resolve",
  ok: true,
  recognition: { ok: false, reason: "unknown-host" },
  outcome: { kind: "not-indexed", fetchable: false },
};
