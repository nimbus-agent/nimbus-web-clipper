import { describe, expect, test } from "vitest";
import { buildClipPayload, buildClipSource, parseTags } from "../../src/shared/clip.ts";
import type { CaptureResult, ClipSource } from "../../src/shared/types.ts";
import { MAX_FULL_PAGE_CHARS } from "../../src/shared/types.ts";

describe("parseTags", () => {
  test("splits on commas, trims, drops empties, dedupes case-sensitively", () => {
    expect(parseTags("AI, machine learning ,AI, ")).toEqual(["AI", "machine learning"]);
  });
  test("keeps multi-word tags and preserves inner spaces", () => {
    expect(parseTags("vector index")).toEqual(["vector index"]);
  });
  test("case-sensitive: AI and ai are distinct", () => {
    expect(parseTags("AI, ai")).toEqual(["AI", "ai"]);
  });
  test("empty input → []", () => {
    expect(parseTags("   ")).toEqual([]);
  });
});

describe("buildClipPayload", () => {
  const cap: CaptureResult = {
    url: "https://ex.com/p",
    title: "Hello",
    mode: "article",
    body: "the body",
    readableFound: true,
  };
  test("maps capture + tags + capturedAt into the gateway request shape", () => {
    expect(buildClipPayload(cap, ["research"], 1750000000000)).toEqual({
      url: "https://ex.com/p",
      title: "Hello",
      mode: "article",
      body: "the body",
      tags: ["research"],
      capturedAt: 1750000000000,
    });
  });
  test("never copies the capture shape onto the wire payload", () => {
    for (const shape of ["readable", "full"] as const) {
      expect("shape" in buildClipPayload({ ...cap, shape }, [], 1)).toBe(false);
    }
  });
  test("never copies the transcript marker onto the wire payload", () => {
    for (const transcript of ["youtube", "track"] as const) {
      expect("transcript" in buildClipPayload({ ...cap, transcript }, [], 1)).toBe(false);
    }
  });
  test("never copies the fallback marker onto the wire payload", () => {
    for (const fallback of ["main", "page"] as const) {
      expect("fallback" in buildClipPayload({ ...cap, fallback }, [], 1)).toBe(false);
    }
  });
  test("includes canonicalUrl only when present (exactOptionalPropertyTypes)", () => {
    const out = buildClipPayload({ ...cap, canonicalUrl: "https://ex.com/p?x" }, [], 1);
    expect(out.canonicalUrl).toBe("https://ex.com/p?x");
    expect("canonicalUrl" in buildClipPayload(cap, [], 1)).toBe(false);
  });

  test("threads a sanitised source onto the payload", () => {
    expect(buildClipPayload({ ...cap, source: { author: "Ada" } }, [], 1).source).toEqual({
      author: "Ada",
    });
  });

  test("a capture with no source produces a payload with no source key", () => {
    expect("source" in buildClipPayload(cap, [], 1)).toBe(false);
  });

  test("the page's object never reaches the payload", () => {
    const source = { author: "Ada", junk: "x" } as unknown as ClipSource;
    const out = buildClipPayload({ ...cap, source }, [], 1);
    expect(out.source).not.toBe(source);
    expect(out.source).toEqual({ author: "Ada" });
  });
});

// The gateway refuses a request over 1 MiB. Only the full-page shape was capped, so a long
// readable article was previewed as "All of it is sent" and then refused: "Too large for
// Nimbus to save." The cap now sits where every clip passes, whatever its mode or shape.
describe("buildClipPayload — the body cap", () => {
  const base: CaptureResult = {
    url: "https://ex.com/long",
    title: "Long",
    mode: "article",
    body: "",
    readableFound: true,
  };
  const over = "x".repeat(1_330_915);

  test("a readable article over the cap is cut to the cap, with a trailing …", () => {
    const body = buildClipPayload({ ...base, body: over, shape: "readable" }, [], 1).body;
    expect(body).toHaveLength(MAX_FULL_PAGE_CHARS + 1);
    expect(body.endsWith("…")).toBe(true);
    expect(body.startsWith("xxxx")).toBe(true);
  });

  test("so is a selection, and a transcript", () => {
    const selection = buildClipPayload({ ...base, mode: "selection", body: over }, [], 1).body;
    const transcript = buildClipPayload({ ...base, body: over, transcript: "youtube" }, [], 1).body;
    expect(selection).toHaveLength(MAX_FULL_PAGE_CHARS + 1);
    expect(transcript).toHaveLength(MAX_FULL_PAGE_CHARS + 1);
  });

  test("a body at the cap, or under it, is sent as it is", () => {
    const exact = "y".repeat(MAX_FULL_PAGE_CHARS);
    expect(buildClipPayload({ ...base, body: exact }, [], 1).body).toBe(exact);
    expect(buildClipPayload({ ...base, body: "short…" }, [], 1).body).toBe("short…");
  });

  test("a body the capture already capped is not cut again", () => {
    const capped = `${"z".repeat(MAX_FULL_PAGE_CHARS)}…`;
    expect(buildClipPayload({ ...base, body: capped, shape: "full" }, [], 1).body).toBe(capped);
  });

  test("the cut never splits a surrogate pair", () => {
    const body = buildClipPayload(
      { ...base, body: `${"x".repeat(MAX_FULL_PAGE_CHARS - 1)}\u{1F600}${"x".repeat(50)}` },
      [],
      1,
    ).body;
    expect(body).toBe(`${"x".repeat(MAX_FULL_PAGE_CHARS - 1)}\u{1F600}…`);
  });

  test("characters that would cost a six-byte escape are removed, so the size holds", () => {
    // A control character or a lone surrogate is `\\uXXXX` in JSON: 200,000 of them is 1.2 MB.
    const controls = buildClipPayload({ ...base, body: "\u0001".repeat(190_000) }, [], 1);
    expect(controls.body).toBe("");
    const lone = buildClipPayload({ ...base, body: `a\ud800b${"\u0002"}c\tD\nE` }, [], 1);
    expect(lone.body).toBe("a\ufffdbc\tD\nE");
    const surrogates = buildClipPayload({ ...base, body: "\ud800".repeat(300_000) }, [], 1);
    expect(new TextEncoder().encode(JSON.stringify(surrogates)).length).toBeLessThan(1024 * 1024);
  });

  test("the request then fits the gateway's 1 MiB, also for three-byte characters", () => {
    const cjk = buildClipPayload({ ...base, body: "\u4e2d".repeat(1_000_000) }, [], 1);
    expect(new TextEncoder().encode(JSON.stringify(cjk)).length).toBeLessThan(1024 * 1024);
  });
});

// A page with no <title> was refused by the gateway (a title must not be empty) and the
// popup said only "Couldn't save this page."
describe("buildClipPayload — the title", () => {
  const base: CaptureResult = {
    url: "https://ex.com/nometa",
    title: "",
    mode: "article",
    body: "text",
    readableFound: true,
  };

  test("an empty or blank title becomes the address, so the gateway accepts the clip", () => {
    expect(buildClipPayload(base, [], 1).title).toBe("https://ex.com/nometa");
    expect(buildClipPayload({ ...base, title: " \n\t " }, [], 1).title).toBe(
      "https://ex.com/nometa",
    );
  });

  test("a real title is sent as it is", () => {
    expect(buildClipPayload({ ...base, title: " Kept " }, [], 1).title).toBe(" Kept ");
  });
});

describe("buildClipSource", () => {
  test("keeps the five known fields", () => {
    expect(
      buildClipSource({
        author: "Ada Lovelace",
        publishedAt: 1_710_149_400_000,
        siteName: "Example Journal",
        lang: "en-GB",
        leadImage: "https://cdn.example.net/hero.jpg",
      }),
    ).toEqual({
      author: "Ada Lovelace",
      publishedAt: 1_710_149_400_000,
      siteName: "Example Journal",
      lang: "en-GB",
      leadImage: "https://cdn.example.net/hero.jpg",
    });
  });

  // The whole point of this function: an extra key cannot ride along. A page
  // that put 60 KB under `source.junk` would otherwise push the item toward
  // the gateway's 64 KB metadata ceiling and make its own clip un-ingestable.
  test("drops any key that is not one of the five", () => {
    const built = buildClipSource({ author: "Ada", junk: "x".repeat(60_000) });
    expect(built).toEqual({ author: "Ada" });
    expect(Object.keys(built ?? {})).toEqual(["author"]);
  });

  test("returns a NEW object, never the caller's", () => {
    const raw = { author: "Ada" };
    expect(buildClipSource(raw)).not.toBe(raw);
  });

  test("truncates prose at 200 and drops over-long structured values", () => {
    const built = buildClipSource({
      author: "a".repeat(500),
      siteName: "s".repeat(500),
      lang: "x".repeat(21),
      leadImage: `https://example.com/${"p".repeat(2100)}`,
    });
    expect(built?.author).toHaveLength(200);
    expect(built?.siteName).toHaveLength(200);
    expect(built?.lang).toBeUndefined();
    expect(built?.leadImage).toBeUndefined();
  });

  test("drops wrong-typed members instead of failing the whole clip", () => {
    expect(buildClipSource({ author: 42, siteName: "Example Journal" })).toEqual({
      siteName: "Example Journal",
    });
  });

  // Prose that is only whitespace is no prose: dropped, not sent as "".
  test("drops prose that is only whitespace", () => {
    expect(buildClipSource({ author: "   ", siteName: "Example Journal" })).toEqual({
      siteName: "Example Journal",
    });
  });

  test("drops a non-integer or out-of-range publishedAt", () => {
    expect(buildClipSource({ publishedAt: 1.5 })).toBeUndefined();
    expect(buildClipSource({ publishedAt: Number.NaN })).toBeUndefined();
    expect(buildClipSource({ publishedAt: 8_640_000_000_000_001 })).toBeUndefined();
  });

  // page-meta.ts scheme-checks what IT reads, but this function's input is
  // whatever __nimbusCapture returned — and a page can overwrite that global.
  // A length check alone would forward a javascript: URL into the index, which
  // the gateway stores unvalidated by design.
  test("drops a lead image that is not an http(s) URL, however short", () => {
    expect(buildClipSource({ leadImage: "javascript:alert(1)" })).toBeUndefined();
    expect(buildClipSource({ leadImage: "data:image/png;base64,AAAA" })).toBeUndefined();
    expect(buildClipSource({ leadImage: "/img/hero.jpg" })).toBeUndefined();
  });

  // The raw string is under the cap; the parsed href is not, because the URL
  // parser percent-encodes each space. The gateway DROPS an over-long
  // leadImage rather than truncating it, so bounding only the raw value would
  // send something the gateway discards while the preview showed it.
  test("drops a lead image that only exceeds the cap once normalised", () => {
    const raw = `https://example.com/${"a b ".repeat(500)}`;
    expect(raw.length).toBeLessThan(2048);
    expect(new URL(raw).href.length).toBeGreaterThan(2048);
    expect(buildClipSource({ leadImage: raw })).toBeUndefined();
  });

  test("keeps a lead image whose normalised form still fits", () => {
    const raw = `https://example.com/${"a".repeat(2000)}`;
    expect(buildClipSource({ leadImage: raw })?.leadImage).toBe(raw);
  });

  test("keeps an absolute http(s) lead image on any origin", () => {
    expect(buildClipSource({ leadImage: "https://images.unsplash.com/p.jpg" })).toEqual({
      leadImage: "https://images.unsplash.com/p.jpg",
    });
  });

  test("undefined, a non-object and an empty result all yield undefined", () => {
    expect(buildClipSource(undefined)).toBeUndefined();
    expect(buildClipSource("nope")).toBeUndefined();
    expect(buildClipSource(null)).toBeUndefined();
    expect(buildClipSource([])).toBeUndefined();
    expect(buildClipSource({})).toBeUndefined();
  });
});
