// @vitest-environment jsdom
// The switches and the transcript language choice Options stores.

import "../../../src/options/options.ts";
import { describe, expect, test } from "vitest";
import {
  bootOptions,
  flush,
  freshChrome,
  harness,
  html,
  input,
  select,
  useOptionsHooks,
} from "./harness.ts";

useOptionsHooks();

describe("preview toggle", () => {
  test("reflects the stored preference", async () => {
    freshChrome();
    harness.storage.set("preview-enabled", false);
    await bootOptions();
    const toggle = document.getElementById("preview-toggle");
    expect(toggle instanceof HTMLInputElement && toggle.checked).toBe(false);
  });

  test("defaults to on when nothing is stored", async () => {
    freshChrome();
    await bootOptions();
    const toggle = document.getElementById("preview-toggle");
    expect(toggle instanceof HTMLInputElement && toggle.checked).toBe(true);
  });

  test("switching it off persists", async () => {
    freshChrome();
    await bootOptions();
    const toggle = document.getElementById("preview-toggle");
    if (toggle instanceof HTMLInputElement) {
      toggle.checked = false;
      toggle.dispatchEvent(new Event("change"));
    }
    await flush();
    expect(harness.storage.get("preview-enabled")).toBe(false);
  });
});

describe("index-search toggle", () => {
  test("reflects the stored preference", async () => {
    freshChrome();
    harness.storage.set("index-search-enabled", true);
    await bootOptions();
    const toggle = document.getElementById("index-toggle");
    expect(toggle instanceof HTMLInputElement && toggle.checked).toBe(true);
  });

  test("defaults to off when nothing is stored", async () => {
    freshChrome();
    await bootOptions();
    const toggle = document.getElementById("index-toggle");
    expect(toggle instanceof HTMLInputElement && toggle.checked).toBe(false);
  });

  test("switching it on persists", async () => {
    freshChrome();
    await bootOptions();
    const toggle = document.getElementById("index-toggle");
    if (toggle instanceof HTMLInputElement) {
      toggle.checked = true;
      toggle.dispatchEvent(new Event("change"));
    }
    await flush();
    expect(harness.storage.get("index-search-enabled")).toBe(true);
  });

  // The opposite fail-safe from the preview toggle: an unreadable preference
  // must never present a wider search as switched on.
  test("falls back to unchecked on a read failure", async () => {
    freshChrome();
    harness.storage.set("index-search-enabled", true);
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "index-search-enabled") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    await bootOptions();
    const toggle = document.getElementById("index-toggle");
    expect(toggle instanceof HTMLInputElement && toggle.checked).toBe(false);
  });
});

describe("pre-review grant-hint toggle", () => {
  test("a stored dismissal leaves it unchecked", async () => {
    freshChrome();
    harness.storage.set("prereview-hint-dismissed", true);
    await bootOptions();
    expect(input("prereview-hint-toggle").checked).toBe(false);
  });

  test("defaults to checked when nothing is stored", async () => {
    freshChrome();
    await bootOptions();
    expect(input("prereview-hint-toggle").checked).toBe(true);
  });

  test("checking it writes dismissed = false", async () => {
    freshChrome();
    harness.storage.set("prereview-hint-dismissed", true);
    await bootOptions();
    const toggle = input("prereview-hint-toggle");
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change"));
    await flush();
    expect(harness.storage.get("prereview-hint-dismissed")).toBe(false);
  });

  test("a rejected save puts the checkbox back to what is stored", async () => {
    freshChrome();
    harness.storage.set("prereview-hint-dismissed", true);
    await bootOptions();
    harness.storageSet.mockRejectedValue(new Error("quota"));
    const toggle = input("prereview-hint-toggle");
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change"));
    await flush();
    expect(toggle.checked).toBe(false);
  });

  // Same fail-safe as the preview toggle: an unreadable preference shows the hint.
  test("stays checked on a read failure", async () => {
    freshChrome();
    harness.storage.set("prereview-hint-dismissed", true);
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "prereview-hint-dismissed") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    await bootOptions();
    expect(input("prereview-hint-toggle").checked).toBe(true);
  });
});

describe("transcript language select", () => {
  test("the real page marks it up with a label and a visible hint", () => {
    const doc = new DOMParser().parseFromString(html, "text/html");
    const sel = doc.querySelector("#stage-trust select#transcript-lang");
    expect(sel).not.toBeNull();
    expect(doc.querySelector('label[for="transcript-lang"]')).not.toBeNull();
    expect(doc.getElementById("transcript-lang-hint")?.textContent?.trim()).toBe(
      "Used only when the video has captions in that language. Nothing is translated. Not yet applied to YouTube's current transcript panel: a YouTube transcript is saved in the language YouTube shows it in.",
    );
    expect(sel?.hasAttribute("title")).toBe(false);
  });

  test("shows the stored value on load", async () => {
    freshChrome();
    harness.storage.set("transcript-lang", "he");
    await bootOptions();
    expect(select("transcript-lang").value).toBe("he");
  });

  test("shows browser when nothing is stored", async () => {
    freshChrome();
    await bootOptions();
    expect(select("transcript-lang").value).toBe("browser");
  });

  test("shows browser when the read rejects", async () => {
    freshChrome();
    harness.storage.set("transcript-lang", "he");
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "transcript-lang") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    await bootOptions();
    expect(select("transcript-lang").value).toBe("browser");
  });

  test("a change writes the key", async () => {
    freshChrome();
    await bootOptions();
    const sel = select("transcript-lang");
    sel.value = "fr";
    sel.dispatchEvent(new Event("change"));
    await flush();
    expect(harness.storage.get("transcript-lang")).toBe("fr");
  });

  test("a slow initial read does not overwrite a choice made meanwhile", async () => {
    freshChrome();
    harness.storage.set("transcript-lang", "he");
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.storageGet.mockImplementation(async (key: string) => {
      const value = harness.storage.get(key);
      if (key === "transcript-lang") {
        await gate;
      }
      return { [key]: value };
    });
    const booting = bootOptions();
    await flush();
    const sel = select("transcript-lang");
    sel.value = "fr";
    sel.dispatchEvent(new Event("change"));
    await flush();
    release();
    await booting;
    await flush();
    expect(sel.value).toBe("fr");
    expect(harness.storage.get("transcript-lang")).toBe("fr");
  });

  test("a rejected write re-reads storage and shows the stored value", async () => {
    freshChrome();
    harness.storage.set("transcript-lang", "he");
    await bootOptions();
    harness.storageSet.mockRejectedValue(new Error("quota"));
    const sel = select("transcript-lang");
    sel.value = "fr";
    sel.dispatchEvent(new Event("change"));
    await flush();
    expect(sel.value).toBe("he");
  });
});

describe("incident-record grant-hint toggle", () => {
  test("a stored dismissal leaves it unchecked", async () => {
    freshChrome();
    harness.storage.set("incidents-hint-dismissed", true);
    await bootOptions();
    expect(input("incidents-hint-toggle").checked).toBe(false);
  });

  test("defaults to checked when nothing is stored", async () => {
    freshChrome();
    await bootOptions();
    expect(input("incidents-hint-toggle").checked).toBe(true);
  });

  test("checking it writes dismissed = false", async () => {
    freshChrome();
    harness.storage.set("incidents-hint-dismissed", true);
    await bootOptions();
    const toggle = input("incidents-hint-toggle");
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change"));
    await flush();
    expect(harness.storage.get("incidents-hint-dismissed")).toBe(false);
  });

  test("a rejected save puts the checkbox back to what is stored", async () => {
    freshChrome();
    harness.storage.set("incidents-hint-dismissed", true);
    await bootOptions();
    harness.storageSet.mockRejectedValue(new Error("quota"));
    const toggle = input("incidents-hint-toggle");
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change"));
    await flush();
    expect(toggle.checked).toBe(false);
  });

  test("stays checked on a read failure", async () => {
    freshChrome();
    harness.storage.set("incidents-hint-dismissed", true);
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "incidents-hint-dismissed") {
        throw new Error("storage unavailable");
      }
      return { [key]: harness.storage.get(key) };
    });
    await bootOptions();
    expect(input("incidents-hint-toggle").checked).toBe(true);
  });
});
