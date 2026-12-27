// @vitest-environment jsdom

// The article, fallback and selection modes, and the source metadata a capture carries.

import "../../../src/capture/capture-in-page.ts";
import { describe, expect, test } from "vitest";
import {
  addCanonicalLink,
  addLink,
  addMetaDescription,
  addOgDescription,
  captureSettled,
  getCapture,
  selectText,
  setArticleDocument,
  setSparseDocument,
  useCapturePageHooks,
} from "./harness.ts";

useCapturePageHooks();

describe("__nimbusCapture registration", () => {
  test("importing the module exposes __nimbusCapture on globalThis", () => {
    expect(typeof getCapture()).toBe("function");
  });
});

describe("a readable page whose article is thin", () => {
  test("is not clipped as that article", async () => {
    // The paragraph is rendered, so the page reads as an article; Readability
    // leaves `aria-hidden` content out of the article it extracts.
    const prose = "A rendered sentence, hidden from readers. ".repeat(20);
    document.body.innerHTML = `<p aria-hidden="true">${prose}</p>`;
    const result = await captureSettled("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
  });
});

describe("article mode", () => {
  test("extracts a readable article via Readability", async () => {
    setArticleDocument();
    const result = await getCapture()("article");

    expect(result.mode).toBe("article");
    expect(result.readableFound).toBe(true);
    expect(result.body.length).toBeGreaterThan(0);
    expect(result.title.length).toBeGreaterThan(0);
    expect(result.body).toContain("local-first index");
    expect(result.url).toBe("http://localhost:3000/");
  });

  test("a blank href does not shadow a valid declaration further down the head", async () => {
    // The bug this guards: `[href]` is satisfied by href="", so taking
    // querySelector's first hit blindly threw away the real canonical below it
    // and the page was filed under the address bar instead.
    setArticleDocument();
    addLink("canonical", "");
    addCanonicalLink("http://localhost:3000/the-real-one");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/the-real-one");
  });

  test("a whitespace-only href is treated as blank, not as a relative URL", async () => {
    setArticleDocument();
    addLink("canonical", "   ");
    addCanonicalLink("http://localhost:3000/the-real-one");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/the-real-one");
  });

  test('rel="alternate canonical" is a canonical declaration', async () => {
    // `rel` is a space-separated token list; an exact-match selector ignores
    // a perfectly valid declaration that carries a second keyword.
    setArticleDocument();
    addLink("alternate canonical", "http://localhost:3000/tokenised");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/tokenised");
  });

  test("the rel keyword is matched case-insensitively, as HTML defines it", async () => {
    // DOCUMENTS INTENT; does not guard the regression. jsdom matches `rel`
    // values case-insensitively on its own, so this passes with or without the
    // `i` flag in the selector. A real browser does NOT — CSS attribute values
    // are case-sensitive by default — so the guard that matters here is the
    // Chromium e2e, not this test. Kept because it states the contract.
    setArticleDocument();
    addLink("Canonical", "http://localhost:3000/upper");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/upper");
  });

  test("includes canonicalUrl when a <link rel=canonical> is present", async () => {
    setArticleDocument();
    addCanonicalLink("http://localhost:3000/canonical-article");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/canonical-article");
  });

  test("a cross-origin canonical is rejected — canonicalUrl absent, canonicalRejected is cross-origin", async () => {
    setArticleDocument();
    addCanonicalLink("https://elsewhere.example/stolen");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBeUndefined();
    expect(result.canonicalRejected).toBe("cross-origin");
  });

  test("a relative canonical is absolutised against the page URL", async () => {
    setArticleDocument();
    addCanonicalLink("/article/5");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/article/5");
    expect(result.canonicalRejected).toBeUndefined();
  });

  test("a root-collapse canonical is rejected when the page is not at the root", async () => {
    window.history.pushState({}, "", "/article/5");
    setArticleDocument();
    addCanonicalLink("http://localhost:3000/");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBeUndefined();
    expect(result.canonicalRejected).toBe("root-collapse");
  });

  test("omits canonicalUrl when no <link rel=canonical> is present", async () => {
    setArticleDocument();
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBeUndefined();
    expect("canonicalUrl" in result).toBe(false);
  });

  test("an empty href canonical link is treated as absent", async () => {
    setArticleDocument();
    addCanonicalLink("");
    const result = await getCapture()("article");

    expect(result.canonicalUrl).toBeUndefined();
  });

  test("uses the Readability-extracted title for the article", async () => {
    setArticleDocument();
    const result = await getCapture()("article");

    // Readability picks the document's <title> for this fixture; pin the exact
    // extracted value rather than a bare non-empty check.
    expect(result.title).toBe("Document Title");
  });
});

describe("fallback (no readable article)", () => {
  test("falls back to the meta description when Readability finds nothing", async () => {
    setSparseDocument();
    addMetaDescription("A short blurb about a sparse page.");
    const result = await captureSettled("article");

    expect(result.mode).toBe("article");
    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("A short blurb about a sparse page.");
    expect(result.title).toBe("Sparse Page");
  });

  test("falls back to the URL when there is no meta description either", async () => {
    setSparseDocument();
    const result = await captureSettled("article");

    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("an og:description-only meta tag is not honored — falls back to the URL", async () => {
    setSparseDocument();
    addOgDescription("Open Graph description, not the standard meta description.");
    const result = await captureSettled("article");

    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("a blank meta description is treated as absent", async () => {
    setSparseDocument();
    addMetaDescription("   ");
    const result = await captureSettled("article");

    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("canonicalUrl is still surfaced on a fallback capture", async () => {
    setSparseDocument();
    addCanonicalLink("http://localhost:3000/sparse");
    const result = await captureSettled("article");

    expect(result.canonicalUrl).toBe("http://localhost:3000/sparse");
    expect(result.readableFound).toBe(false);
  });
});

describe("selection mode", () => {
  test("captures the highlighted text and marks readableFound true", async () => {
    setArticleDocument();
    const heading = document.querySelector("h1");
    if (heading === null) {
      throw new Error("test setup: expected an h1 in the document");
    }
    selectText(heading);

    const result = await getCapture()("selection");

    expect(result.mode).toBe("selection");
    expect(result.body).toBe("How Nimbus Captures Pages");
    expect(result.readableFound).toBe(true);
  });

  test("trims surrounding whitespace from the selected text", async () => {
    document.body.innerHTML = `<p id="p">   padded text   </p>`;
    const p = document.getElementById("p");
    if (p === null) {
      throw new Error("test setup: expected #p in the document");
    }
    selectText(p);

    const result = await getCapture()("selection");

    expect(result.body).toBe("padded text");
  });

  test("an empty selection yields an empty body and readableFound false", async () => {
    setArticleDocument();
    window.getSelection()?.removeAllRanges();

    const result = await getCapture()("selection");

    expect(result.mode).toBe("selection");
    expect(result.body).toBe("");
    expect(result.readableFound).toBe(false);
  });

  test("selection mode does not run Readability — body is exactly the selection", async () => {
    setArticleDocument();
    const heading = document.querySelector("h1");
    if (heading === null) {
      throw new Error("test setup: expected an h1 in the document");
    }
    selectText(heading);

    const result = await getCapture()("selection");

    expect(result.body).not.toContain("local-first index");
  });

  test("includes canonicalUrl in selection mode as well", async () => {
    setArticleDocument();
    addCanonicalLink("http://localhost:3000/selection-canonical");
    const heading = document.querySelector("h1");
    if (heading === null) {
      throw new Error("test setup: expected an h1 in the document");
    }
    selectText(heading);

    const result = await getCapture()("selection");

    expect(result.canonicalUrl).toBe("http://localhost:3000/selection-canonical");
  });
});

/** A `<meta>` carrying either spelling of the key — `name` for `author`,
 *  `property` for the OpenGraph and `article:*` tags. */
function addMeta(attr: "name" | "property", key: string, content: string): void {
  const meta = document.createElement("meta");
  meta.setAttribute(attr, key);
  meta.setAttribute("content", content);
  document.head.appendChild(meta);
}

/** Readability reads JSON-LD internally, which is how the article path gets
 *  metadata a page never wrote into a `<meta>` tag. */
function addJsonLd(value: unknown): void {
  const script = document.createElement("script");
  script.setAttribute("type", "application/ld+json");
  script.textContent = JSON.stringify(value);
  document.head.appendChild(script);
}

describe("source metadata", () => {
  test("the article path prefers Readability's reading over the meta tag", async () => {
    setArticleDocument();
    addMeta("name", "author", "Meta Tag Author");
    addJsonLd({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: "How Nimbus Captures Pages",
      author: { "@type": "Person", name: "Ada Lovelace" },
    });

    expect((await getCapture()("article")).source?.author).toBe("Ada Lovelace");
  });

  test("the meta tag fills a gap Readability leaves", async () => {
    setArticleDocument();
    addMeta("property", "og:site_name", "Example Journal");
    addMeta("property", "og:image", "/img/hero.jpg");

    const source = (await getCapture()("article")).source;

    expect(source?.siteName).toBe("Example Journal");
    expect(source?.leadImage).toBe("http://localhost:3000/img/hero.jpg");
  });

  test("the selection path carries page metadata", async () => {
    setArticleDocument();
    addMeta("name", "author", "Ada Lovelace");
    const heading = document.querySelector("h1");
    if (heading === null) {
      throw new Error("test setup: expected an h1 in the document");
    }
    selectText(heading);

    const result = await getCapture()("selection");

    expect(result.mode).toBe("selection");
    expect(result.source?.author).toBe("Ada Lovelace");
  });

  test("the fallback path carries page metadata", async () => {
    setSparseDocument();
    addMeta("name", "author", "Ada Lovelace");

    const result = await captureSettled("article");

    expect(result.readableFound).toBe(false);
    expect(result.source?.author).toBe("Ada Lovelace");
  });

  // Pins the MEASURED behaviour of @mozilla/readability 0.6.0 rather than the
  // hoped-for one: on a page it cannot read, `parse()` returns null outright
  // and its JSON-LD reading goes with it. So the fallback path's metadata comes
  // from readPageMeta alone, and a reader who assumes JSON-LD is covered here
  // has this test to correct them. If an upgrade starts returning metadata for
  // unreadable pages, this failing is the signal to widen the claim — not a
  // regression.
  test("on a page Readability cannot read at all, JSON-LD is NOT picked up", async () => {
    setSparseDocument();
    addJsonLd({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: "Sparse Page",
      author: { "@type": "Person", name: "Ada Lovelace" },
    });

    const result = await captureSettled("article");

    expect(result.readableFound).toBe(false);
    expect(result.source?.author).toBeUndefined();
  });

  // Absent, not an empty object: `{}` on the wire is noise the gateway would
  // have to strip, and buildClipSource returns undefined for it anyway.
  test("a page exposing nothing carries no source at all", async () => {
    setSparseDocument();
    document.documentElement.removeAttribute("lang");

    expect((await captureSettled("article")).source).toBeUndefined();
  });

  // The page's own meta tags carry no date here — only Readability's JSON-LD
  // reading does — so a publishedAt on the result can only have come through
  // the Readability arm of the merge.
  test("the article path takes its publish date from Readability's JSON-LD reading", async () => {
    setArticleDocument();
    addJsonLd({
      "@context": "https://schema.org",
      "@type": "Article",
      headline: "How Nimbus Captures Pages",
      datePublished: "2024-03-01T09:30:00Z",
    });

    expect((await getCapture()("article")).source?.publishedAt).toBe(
      Date.parse("2024-03-01T09:30:00Z"),
    );
  });

  test("the article path carries the page's language", async () => {
    setArticleDocument();
    document.documentElement.setAttribute("lang", "en-GB");
    try {
      expect((await getCapture()("article")).source?.lang).toBe("en-GB");
    } finally {
      document.documentElement.removeAttribute("lang");
    }
  });
});

describe("selection mode without a selection object", () => {
  // Some frames hand back `null` from getSelection(); that is an empty
  // selection, never a crash.
  test("a null selection is an empty, unreadable body", async () => {
    setArticleDocument();
    const original = window.getSelection;
    window.getSelection = () => null;
    try {
      const result = await getCapture()("selection");
      expect(result.body).toBe("");
      expect(result.readableFound).toBe(false);
    } finally {
      window.getSelection = original;
    }
  });
});

// `document.title` is empty on a page with no <title>: plain text, many generated pages,
// a server's bare "not found". The gateway refuses an empty title, so the clip was lost.
describe("a page with no title", () => {
  test("the first heading is the title", async () => {
    setArticleDocument();
    document.title = "";
    const selection = await getCapture()("selection");
    expect(selection.title).toBe("How Nimbus Captures Pages");
  });

  test("a heading's whitespace is collapsed, and a long one is clipped", async () => {
    document.title = "   ";
    document.body.innerHTML = `<h1>  A   heading\n over  two lines </h1><p>text</p>`;
    expect((await getCapture()("selection")).title).toBe("A heading over two lines");
    document.body.innerHTML = `<h1>${"w".repeat(500)}</h1>`;
    expect((await getCapture()("selection")).title).toHaveLength(200);
  });

  test("the clip of a long heading never splits a surrogate pair", async () => {
    document.title = "";
    document.body.innerHTML = `<h1>${"w".repeat(199)}\u{1F600} and more</h1>`;
    const title = (await getCapture()("selection")).title;
    expect(title).toBe("w".repeat(199));
    // No lone surrogate is left at the end.
    expect(/[\ud800-\udbff]$/.test(title)).toBe(false);
  });

  // Where the 200-unit cut falls against a surrogate, one row per side of it.
  test.each([
    ["a pair that ends on the limit is kept", `${"w".repeat(198)}\u{1F600}tail`, 200],
    ["a high surrogate with no partner on the limit goes", `${"w".repeat(199)}\uD800tail`, 199],
    ["a low surrogate with no partner on the limit stays", `${"w".repeat(199)}\uDC00tail`, 200],
    ["a pair that starts past the limit changes nothing", `${"w".repeat(200)}\u{1F600}`, 200],
    ["a heading of exactly the limit is not cut", `${"w".repeat(199)}\uD800`, 200],
  ])("%s", async (_name, heading, kept) => {
    document.title = "";
    document.body.innerHTML = "<h1></h1><p>text</p>";
    const h1 = document.querySelector("h1");
    if (h1 !== null) h1.textContent = heading;
    expect((await getCapture()("selection")).title).toBe(heading.slice(0, kept));
  });

  test("with no heading either, the address is the title", async () => {
    document.title = "";
    document.body.innerHTML = "<p>only a paragraph</p>";
    expect((await getCapture()("selection")).title).toBe("http://localhost:3000/");
  });

  test("an empty heading is passed over for the next one", async () => {
    document.title = "";
    document.body.innerHTML = "<h1> </h1><h1>Second</h1>";
    expect((await getCapture()("selection")).title).toBe("Second");
  });

  test("a page that has a title keeps it, untouched", async () => {
    setArticleDocument();
    expect((await getCapture()("selection")).title).toBe("Document Title");
  });
});
