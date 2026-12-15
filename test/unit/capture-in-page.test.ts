// @vitest-environment jsdom
// test/unit/capture-in-page.test.ts
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import "../../src/capture/capture-in-page.ts";
import { readFullPageText } from "../../src/capture/full-page.ts";
import type { CaptureResult } from "../../src/shared/types.ts";

type CaptureFn = (
  mode: string,
  shape?: string,
  opts?: { interactive: boolean },
) => Promise<CaptureResult>;

function getCapture(): CaptureFn {
  return (globalThis as unknown as { __nimbusCapture: CaptureFn }).__nimbusCapture;
}

// Long, multi-paragraph prose so Mozilla Readability's scoring heuristics
// recognize the container as the article and extract it.
const PARAGRAPH_A =
  "Nimbus is a local-first index that keeps every clipped page on the owner's own machine, " +
  "never syncing content to a remote server or third-party cloud. The web clipper is a thin " +
  "client: it only ever talks to a gateway bound to the loopback interface, and the bearer " +
  "token that authorizes each request is minted once during an explicit pairing ceremony.";
const PARAGRAPH_B =
  "Readability was chosen because it is a well-understood, widely deployed heuristic for " +
  "separating the substantive prose of an article from surrounding navigation, ads, and " +
  "boilerplate. Given a full document, it scores candidate containers by paragraph density " +
  "and link density, then reassembles the highest-scoring subtree into a clean article body.";
const PARAGRAPH_C =
  "When Readability cannot find enough qualifying text, the capture path falls back to a " +
  "short bookmark-style body built from the page's meta description, or from the URL itself " +
  "if no description is present. This keeps every capture usable even on pages that are " +
  "mostly interactive chrome, like dashboards, search results, or single-page applications.";
const PARAGRAPH_D =
  "Selection capture is a separate, simpler path: whatever text the user has highlighted on " +
  "the page is read directly from the window selection object and sent as-is, bypassing the " +
  "Readability parse entirely. This gives the user a precise, deliberate way to clip a single " +
  "quote or passage without pulling in the rest of the surrounding page.";

function setArticleDocument(): void {
  document.title = "Document Title";
  document.body.innerHTML = `
    <nav><a href="/one">One</a><a href="/two">Two</a></nav>
    <article>
      <h1>How Nimbus Captures Pages</h1>
      <p>${PARAGRAPH_A}</p>
      <p>${PARAGRAPH_B}</p>
      <p>${PARAGRAPH_C}</p>
      <p>${PARAGRAPH_D}</p>
    </article>
    <footer>Copyright</footer>
  `;
}

function setSparseDocument(): void {
  document.title = "Sparse Page";
  document.body.innerHTML = `<div id="app"><button>Load</button></div>`;
}

function addMetaDescription(content: string): void {
  const meta = document.createElement("meta");
  meta.setAttribute("name", "description");
  meta.setAttribute("content", content);
  document.head.appendChild(meta);
}

function addOgDescription(content: string): void {
  const meta = document.createElement("meta");
  meta.setAttribute("property", "og:description");
  meta.setAttribute("content", content);
  document.head.appendChild(meta);
}

function addCanonicalLink(href: string): void {
  addLink("canonical", href);
}

/** Same, but with the `rel` spelled explicitly — for the token-list and
 *  casing variants HTML allows and an exact-match selector would drop. */
function addLink(rel: string, href: string): void {
  const link = document.createElement("link");
  link.setAttribute("rel", rel);
  link.setAttribute("href", href);
  document.head.appendChild(link);
}

function selectText(node: Node): void {
  const range = document.createRange();
  range.selectNodeContents(node);
  const selection = window.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

beforeEach(() => {
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  document.title = "";
  window.getSelection()?.removeAllRanges();
  // Reset the page path back to the jsdom default root before every test — a
  // few canonical tests below push a non-root path to exercise root-collapse,
  // and without this every test that follows would silently inherit it.
  window.history.pushState({}, "", "/");
});

describe("__nimbusCapture registration", () => {
  test("importing the module exposes __nimbusCapture on globalThis", () => {
    expect(typeof getCapture()).toBe("function");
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
    const result = await getCapture()("article");

    expect(result.mode).toBe("article");
    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("A short blurb about a sparse page.");
    expect(result.title).toBe("Sparse Page");
  });

  test("falls back to the URL when there is no meta description either", async () => {
    setSparseDocument();
    const result = await getCapture()("article");

    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("an og:description-only meta tag is not honored — falls back to the URL", async () => {
    setSparseDocument();
    addOgDescription("Open Graph description, not the standard meta description.");
    const result = await getCapture()("article");

    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("a blank meta description is treated as absent", async () => {
    setSparseDocument();
    addMetaDescription("   ");
    const result = await getCapture()("article");

    expect(result.readableFound).toBe(false);
    expect(result.body).toBe("http://localhost:3000/");
  });

  test("canonicalUrl is still surfaced on a fallback capture", async () => {
    setSparseDocument();
    addCanonicalLink("http://localhost:3000/sparse");
    const result = await getCapture()("article");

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

    const result = await getCapture()("article");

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

    const result = await getCapture()("article");

    expect(result.readableFound).toBe(false);
    expect(result.source?.author).toBeUndefined();
  });

  // Absent, not an empty object: `{}` on the wire is noise the gateway would
  // have to strip, and buildClipSource returns undefined for it anyway.
  test("a page exposing nothing carries no source at all", async () => {
    setSparseDocument();
    document.documentElement.removeAttribute("lang");

    expect((await getCapture()("article")).source).toBeUndefined();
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

describe("full-page shape", () => {
  function setInnerText(value: string): void {
    Object.defineProperty(document.body, "innerText", { value, configurable: true });
  }

  afterEach(() => {
    Reflect.deleteProperty(document.body, "innerText");
    document.body.style.display = "";
  });

  test("readFullPageText: a null body reads as empty", () => {
    const xml = document.implementation.createDocument(null, "root");
    expect(xml.body).toBeNull();
    expect(readFullPageText(xml)).toBe("");
  });

  test("readFullPageText: a non-rendered body reads as empty even with innerText set", () => {
    setInnerText("script text that must not leak");
    document.body.style.display = "none";
    expect(readFullPageText(document)).toBe("");
  });

  test("readFullPageText: a body under a hidden <html> reads as empty", () => {
    setInnerText("script text that must not leak");
    document.documentElement.style.display = "none";
    try {
      expect(readFullPageText(document)).toBe("");
    } finally {
      document.documentElement.style.display = "";
    }
  });

  // jsdom has no checkVisibility; set it on the body to reach the branch a real
  // browser takes, and delete it so the other tests keep jsdom's shape.
  test.each([
    [false, ""],
    [true, "hello world"],
  ])("readFullPageText: body.checkVisibility() %s reads %j", (visible, expected) => {
    setInnerText("  hello \t world  ");
    expect("checkVisibility" in document.body).toBe(false);
    Object.assign(document.body, { checkVisibility: () => visible });
    try {
      expect(readFullPageText(document)).toBe(expected);
    } finally {
      Reflect.deleteProperty(document.body, "checkVisibility");
    }
  });

  test("readFullPageText: a rendered body reads normalised", () => {
    setInnerText("  hello \t world \r\n\r\n\r\n\r\nbye  ");
    expect(readFullPageText(document)).toBe("hello world\n\nbye");
  });

  test("full shape captures the visible text without a Readability parse", async () => {
    setArticleDocument();
    setInnerText("Nav One Two\n\nThe whole page text\n\nCopyright");
    const result = await getCapture()("article", "full");

    expect(result.mode).toBe("article");
    expect(result.readableFound).toBe(true);
    expect(result.body).toBe("Nav One Two\n\nThe whole page text\n\nCopyright");
    expect(result.title).toBe("Document Title");
    expect(result.shape).toBeUndefined();
  });

  test("full shape takes source metadata from the page's own tags", async () => {
    setArticleDocument();
    setInnerText("some text");
    const meta = document.createElement("meta");
    meta.setAttribute("property", "og:site_name");
    meta.setAttribute("content", "Example Site");
    document.head.appendChild(meta);
    expect((await getCapture()("article", "full")).source?.siteName).toBe("Example Site");
  });

  test("full shape with no text falls back to the meta description, unreadable", async () => {
    setArticleDocument();
    addMetaDescription("A description");
    setInnerText("   \n  ");
    const result = await getCapture()("article", "full");

    expect(result.body).toBe("A description");
    expect(result.readableFound).toBe(false);
  });

  test("full shape with no text and no description falls back to the URL", async () => {
    setArticleDocument();
    setInnerText("");
    const result = await getCapture()("article", "full");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
  });

  test("a huge page is capped, with the cut marked", async () => {
    setInnerText("y".repeat(2_000_000));
    const result = await getCapture()("article", "full");

    expect(result.body).toHaveLength(200_001);
    expect(result.body.endsWith("…")).toBe(true);
  });

  test("a non-rendered body falls back rather than leaking text", async () => {
    setArticleDocument();
    setInnerText("hidden script text");
    document.body.style.display = "none";
    const result = await getCapture()("article", "full");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
  });

  test.each([[undefined], ["readable"], ["bogus"]])(
    "shape %j behaves as readable",
    async (shape) => {
      setArticleDocument();
      setInnerText("full text that must not be used");
      const result = await getCapture()("article", shape);

      expect(result.readableFound).toBe(true);
      expect(result.body).toContain("local-first index");
      expect(result.body).not.toContain("must not be used");
    },
  );

  test("selection mode ignores shape", async () => {
    setArticleDocument();
    const p = document.querySelector("p");
    if (p) selectText(p);
    const result = await getCapture()("selection", "full");

    expect(result.mode).toBe("selection");
    expect(result.body).toContain("local-first index");
  });
});

describe("HTML5 caption track", () => {
  interface FakeTrack {
    mode: TextTrackMode;
    cues: Array<{ text: string }> | null;
    modeWrites: TextTrackMode[];
    loaded: boolean;
    element?: HTMLTrackElement;
  }

  /** A `<video>` with one captions `<track>` whose TextTrack is already loaded. */
  function addCaptionedVideo(cues: string[], width = 640, height = 360): FakeTrack {
    const video = document.createElement("video");
    video.getBoundingClientRect = () => ({ width, height }) as DOMRect;
    const el = document.createElement("track");
    el.setAttribute("src", "captions.vtt");
    el.setAttribute("kind", "captions");
    const fake: FakeTrack = {
      mode: "disabled",
      cues: cues.map((text) => ({ text })),
      modeWrites: [],
      loaded: true,
    };
    let mode: TextTrackMode = "disabled";
    const track = {
      get mode(): TextTrackMode {
        return mode;
      },
      set mode(m: TextTrackMode) {
        mode = m;
        fake.mode = m;
        fake.modeWrites.push(m);
      },
      get cues(): Array<{ text: string }> | null {
        return fake.cues;
      },
    };
    Object.defineProperty(el, "track", { value: track, configurable: true });
    Object.defineProperty(el, "readyState", {
      get: () => (fake.loaded ? 2 : 0),
      configurable: true,
    });
    fake.element = el;
    video.append(el);
    document.body.append(video);
    return fake;
  }

  test("an article with a captioned video keeps its article; the track is untouched", async () => {
    setArticleDocument();
    const track = addCaptionedVideo(["Never read."]);
    const result = await getCapture()("article");

    expect(result.body).toContain("local-first index");
    expect(result.body).not.toContain("Never read.");
    expect("transcript" in result).toBe(false);
    expect(track.modeWrites).toEqual([]);
  });

  test("no article and a captioned video: the track's cues are the clip", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Hello <b>there</b>.", "General &amp; Kenobi."]);
    const result = await getCapture()("article");

    expect(result).toEqual({
      url: "http://localhost:3000/",
      title: "Sparse Page",
      mode: "article",
      body: "Hello there. General & Kenobi.",
      readableFound: true,
      transcript: "track",
    });
    // Switched to hidden to load it, then put back.
    expect(track.modeWrites).toEqual(["hidden", "disabled"]);
    expect(track.mode).toBe("disabled");
  });

  test("a non-interactive capture never switches a disabled track", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Hidden words."]);
    const result = await getCapture()("article", "readable", { interactive: false });

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
    expect(track.modeWrites).toEqual([]);
  });

  test("a captioned video whose track has no cues falls back to the bookmark", async () => {
    setSparseDocument();
    addCaptionedVideo([]);
    const result = await getCapture()("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });

  test("a video that is not laid out is not the main video", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Offscreen."], 0, 0);
    const result = await getCapture()("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(track.modeWrites).toEqual([]);
  });

  test("the full shape on a non-YouTube page never reads the track", async () => {
    setSparseDocument();
    Object.defineProperty(document.body, "innerText", { value: "", configurable: true });
    try {
      const track = addCaptionedVideo(["Not in full shape."]);
      const result = await getCapture()("article", "full");
      expect(result.body).toBe("http://localhost:3000/");
      expect(track.modeWrites).toEqual([]);
    } finally {
      Reflect.deleteProperty(document.body, "innerText");
    }
  });

  test("a URL change while the track loads: no transcript, the new URL's bookmark", async () => {
    setSparseDocument();
    const track = addCaptionedVideo(["Old page words."]);
    track.loaded = false;
    const pending = getCapture()("article");
    window.history.pushState({}, "", "/elsewhere");
    document.title = "Elsewhere";
    track.loaded = true;
    track.element?.dispatchEvent(new Event("load"));
    const result = await pending;

    expect(result.url).toBe("http://localhost:3000/elsewhere");
    expect(result.title).toBe("Elsewhere");
    expect(result.body).toBe("http://localhost:3000/elsewhere");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });

  test("nothing at all: the bookmark", async () => {
    setSparseDocument();
    const result = await getCapture()("article");

    expect(result.body).toBe("http://localhost:3000/");
    expect(result.readableFound).toBe(false);
    expect("transcript" in result).toBe(false);
  });
});

describe("one capture at a time", () => {
  test("a capture that rejects does not wedge the next one", async () => {
    setArticleDocument();
    const spy = vi.spyOn(document, "cloneNode").mockImplementationOnce(() => {
      throw new Error("boom");
    });
    try {
      await expect(getCapture()("article")).rejects.toThrow("boom");
    } finally {
      spy.mockRestore();
    }
    expect((await getCapture()("article")).body).toContain("local-first index");
  });

  // jsdom has no innerText; the full shape reads it.
  function withInnerText(text: string): void {
    Object.defineProperty(document.body, "innerText", { value: text, configurable: true });
  }
  afterEach(() => {
    Reflect.deleteProperty(document.body, "innerText");
  });

  test("readable and full on an ordinary page run separately, each in its own shape", async () => {
    setArticleDocument();
    withInnerText("Whole page text, navigation and all.");
    const soloReadable = await getCapture()("article", "readable");
    const soloFull = await getCapture()("article", "full");
    expect(soloFull).not.toEqual(soloReadable);

    const [readable, full] = await Promise.all([
      getCapture()("article", "readable"),
      getCapture()("article", "full"),
    ]);
    expect(readable).toEqual(soloReadable);
    expect(full).toEqual(soloFull);
  });

  test("an absent shape shares the readable run", async () => {
    setArticleDocument();
    const first = getCapture()("article");
    const second = getCapture()("article", "readable");
    expect(second).toBe(first);
    await first;
  });

  test("identical calls on an ordinary page share one run", async () => {
    setArticleDocument();
    withInnerText("Whole page text.");
    const first = getCapture()("article", "full");
    const second = getCapture()("article", "full");
    expect(second).toBe(first);
    await first;
  });

  test("a previous build's lone in-flight promise is replaced, never returned", async () => {
    setArticleDocument();
    const old = Promise.resolve({ stale: true });
    (globalThis as unknown as { __nimbusCaptureInFlight: unknown }).__nimbusCaptureInFlight = old;
    const result = await getCapture()("article");
    expect(result.body).toContain("local-first index");
  });
});
