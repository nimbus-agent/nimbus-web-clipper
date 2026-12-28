// @vitest-environment jsdom
// Recognised surfaces: the list, its page-access grants and the ambient toggle.

import "../../../src/options/options.ts";
import { describe, expect, test, vi } from "vitest";
import { addSurface, onAmbientChange } from "../../../src/options/options/surfaces-section.ts";
import {
  boot,
  bootOptions,
  button,
  clickFor,
  el,
  flush,
  freshChrome,
  harness,
  input,
  select,
  useOptionsHooks,
} from "./harness.ts";

useOptionsHooks();

describe("recognised surfaces", () => {
  test("the product picker is populated from the registry, not the fixture", async () => {
    await boot();

    expect([...select("surface-product").options].map((o) => o.value)).toEqual([
      "bitbucket",
      "circleci",
      "confluence",
      "github",
      "gitlab",
      "jenkins",
      "jira",
      "sentry",
    ]);
  });

  test("adding a valid origin stores it and renders a row", async () => {
    await boot();
    input("surface-origin").value = "https://corp.example/jenkins";
    select("surface-product").value = "jenkins";

    button("surface-add").click();
    await flush();

    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://corp.example/jenkins", product: "jenkins" },
    ]);
    expect(el("surface-list").textContent).toContain("https://corp.example/jenkins");
    expect(el("surface-status").textContent).toBe("Added https://corp.example/jenkins as Jenkins.");
  });

  test("adding an address already listed says so, and says when it changed what the address is", async () => {
    await boot();
    const add = async (origin: string, product: string): Promise<string | null> => {
      input("surface-origin").value = origin;
      select("surface-product").value = product;
      button("surface-add").click();
      await flush();
      return el("surface-status").textContent;
    };

    expect(await add("https://corp.example/jira", "jira")).toBe(
      "Added https://corp.example/jira as Jira.",
    );
    // The same address with a trailing slash is the same entry.
    expect(await add("https://corp.example/jira/", "jira")).toBe(
      "https://corp.example/jira is already listed as Jira.",
    );
    expect(await add("https://corp.example/jira/", "confluence")).toBe(
      "https://corp.example/jira is now Confluence (it was Jira).",
    );
    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://corp.example/jira", product: "confluence" },
    ]);
  });

  test("a built-in site is not stored a second time: its own row is pointed to", async () => {
    await boot();
    input("surface-origin").value = "https://github.com";
    select("surface-product").value = "github";

    button("surface-add").click();
    await flush();

    expect(el("surface-status").textContent).toBe(
      "github.com is built in as GitHub. Use its row above.",
    );
    expect(harness.storage.get("origins") ?? []).toEqual([]);
    // What was typed stays in the box: nothing was done with it.
    expect(input("surface-origin").value).toBe("https://github.com");

    // A path under a built-in host is the user's own instance, and is added.
    input("surface-origin").value = "https://github.com/enterprise";
    button("surface-add").click();
    await flush();
    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://github.com/enterprise", product: "github" },
    ]);
  });

  test("a built-in host on another scheme or port is the user's own, and is added", async () => {
    // Matched by host alone, both were refused as built in, though the built-in row covers
    // only https://github.com.
    await boot();
    select("surface-product").value = "github";
    for (const origin of ["http://github.com", "https://github.com:8443"]) {
      input("surface-origin").value = origin;
      button("surface-add").click();
      await flush();
      expect(el("surface-status").textContent).toBe(`Added ${origin} as GitHub.`);
    }
    expect(harness.storage.get("origins")).toEqual([
      { origin: "http://github.com", product: "github" },
      { origin: "https://github.com:8443", product: "github" },
    ]);
  });

  test("two Add clicks that overlap report what each one's write found", async () => {
    // The earlier entry was read before the write was queued, so the second click saw none
    // and said "Added" for an address the first had already listed as something else.
    await boot();
    input("surface-origin").value = "https://corp.example/jira";
    select("surface-product").value = "jira";
    button("surface-add").click();
    input("surface-origin").value = "https://corp.example/jira";
    select("surface-product").value = "confluence";
    button("surface-add").click();
    await flush();

    expect(el("surface-status").textContent).toBe(
      "https://corp.example/jira is now Confluence (it was Jira).",
    );
    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://corp.example/jira", product: "confluence" },
    ]);
  });

  test("a non-self-hostable product is rejected even if forced past the picker", async () => {
    // The picker only ever renders SELF_HOSTABLE_PRODUCTS (Linear is excluded,
    // per the test above), so this drives the option in directly to pin that
    // `addSurface` itself refuses it — not just that the picker doesn't offer
    // it.
    await boot();
    const productSelect = select("surface-product");
    const option = document.createElement("option");
    option.value = "linear";
    productSelect.append(option);
    productSelect.value = "linear";
    input("surface-origin").value = "https://corp.example/linear";

    button("surface-add").click();
    await flush();

    expect(el("surface-status").textContent).toBe("Pick what this instance is running.");
    expect(harness.storage.get("origins")).toBeUndefined();
  });

  test("an origin with no scheme is rejected with guidance, and nothing is stored", async () => {
    await boot();
    input("surface-origin").value = "corp.example/jenkins";

    button("surface-add").click();
    await flush();

    expect(el("surface-status").textContent).toContain("full URL");
    expect(harness.storage.get("origins")).toBeUndefined();
  });

  test("Grant requests the HOST pattern, not the path-scoped one", async () => {
    await boot();
    input("surface-origin").value = "https://corp.example/jenkins";
    button("surface-add").click();
    await flush();

    // Built-in rows are always in the list too now, so target the newly added
    // entry's own Grant button rather than the first one in the list.
    [...el("surface-list").querySelectorAll<HTMLButtonElement>("button[data-action='grant']")]
      .find((b) => b.dataset["origin"] === "https://corp.example/jenkins")
      ?.click();
    await flush();

    expect(harness.permissionsRequest).toHaveBeenCalledWith({
      origins: ["https://corp.example/*"],
    });
  });

  test("interleaved mutations do not lose an update", async () => {
    await boot();
    // Delay the storage READ so a second click can start before the first write
    // lands — the interleaving that would otherwise drop one of the two edits.
    // Snapshot the value at REQUEST time and hand it back later. Two handlers
    // that both read before either writes then see the same list — which is
    // exactly the interleaving that drops one of the two edits.
    harness.storageGet.mockImplementation((key: string) => {
      const snapshot = harness.storage.get(key);
      return new Promise((r) => setTimeout(() => r({ [key]: snapshot }), 5));
    });

    input("surface-origin").value = "https://a.example/jira";
    select("surface-product").value = "jira";
    button("surface-add").click();
    input("surface-origin").value = "https://b.example/jenkins";
    select("surface-product").value = "jenkins";
    button("surface-add").click();

    await vi.waitFor(() => {
      expect(harness.storage.get("origins")).toHaveLength(2);
    });
    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://a.example/jira", product: "jira" },
      { origin: "https://b.example/jenkins", product: "jenkins" },
    ]);
  });

  test("a failed revoke is reported, and does not claim siblings were affected", async () => {
    await boot();
    input("surface-origin").value = "https://corp.example/jenkins";
    button("surface-add").click();
    await flush();
    // Built-in rows are always in the list too now, so target the newly added
    // entry's own Grant/Revoke buttons rather than the first ones in the list.
    [...el("surface-list").querySelectorAll<HTMLButtonElement>("button[data-action='grant']")]
      .find((b) => b.dataset["origin"] === "https://corp.example/jenkins")
      ?.click();
    await flush();

    harness.permissionsRemove.mockResolvedValueOnce(false);
    [...el("surface-list").querySelectorAll<HTMLButtonElement>("button[data-action='revoke']")]
      .find((b) => b.dataset["origin"] === "https://corp.example/jenkins")
      ?.click();
    await flush();

    expect(el("surface-status").textContent).toBe("Page access could not be revoked.");
  });

  test("Remove drops the entry from storage", async () => {
    await boot();
    input("surface-origin").value = "https://corp.example/jenkins";
    button("surface-add").click();
    await flush();

    el("surface-list").querySelector<HTMLButtonElement>("button[data-action='remove']")?.click();
    await flush();

    expect(harness.storage.get("origins")).toEqual([]);
  });
});

describe("built-in surfaces in the list", () => {
  test("built-ins are listed even with no stored origins, so they can be granted at all", async () => {
    freshChrome();
    await bootOptions();
    const text = document.getElementById("surface-list")?.textContent ?? "";
    expect(text).toContain("github.com");
    expect(text).toContain("gitlab.com");
    expect(text).toContain("bitbucket.org");
    expect(text).toContain("*.atlassian.net");
  });

  test("granting a built-in requests exactly its host pattern", async () => {
    freshChrome();
    await bootOptions();
    clickFor("grant", "github.com");
    await flush();
    expect(harness.permissionsRequest).toHaveBeenCalledWith({
      origins: ["https://github.com/*"],
    });
  });

  test("the Jira Cloud row asks for the tenant wildcard", async () => {
    freshChrome();
    await bootOptions();
    clickFor("grant", "*.atlassian.net");
    await flush();
    expect(harness.permissionsRequest).toHaveBeenCalledWith({
      origins: ["https://*.atlassian.net/*"],
    });
  });

  test("revoking Confluence warns that Jira loses page access too", async () => {
    // Confluence and Jira are the first built-in pair to SHARE one host
    // permission (`https://*.atlassian.net/*`), so revoking either row withdraws
    // page access for both. The note has to say so — and it nearly did not: a
    // built-in row's `origin` is its display label (`*.atlassian.net/wiki`),
    // which `splitOrigin` cannot parse, so keying siblings off the parsed host
    // alone found none and the warning silently never fired.
    freshChrome();
    harness.grantedOrigins.add("https://*.atlassian.net/*");
    await bootOptions();

    clickFor("revoke", "*.atlassian.net/wiki");
    await flush();

    const status = el("surface-status").textContent ?? "";
    expect(status).toContain("Page access is granted per host");
    expect(status).toContain("*.atlassian.net");
  });

  test("the remove action is inert for a built-in row even if a crafted click reaches it", async () => {
    // renderSurfaceList never emits a Remove button for a built-in row — this
    // pins the handler's own defence-in-depth guard against a future change to
    // that renderer, by reaching the handler directly with a fabricated one.
    freshChrome();
    await bootOptions();
    const crafted = document.createElement("button");
    crafted.type = "button";
    crafted.dataset["action"] = "remove";
    crafted.dataset["origin"] = "github.com";
    document.getElementById("surface-list")?.append(crafted);

    crafted.click();
    await flush();

    expect(harness.storage.get("origins")).toBeUndefined();
  });
});

describe("the ambient toggle", () => {
  test("checking it stores the pattern", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    await bootOptions();
    const toggle = [...document.querySelectorAll('[data-action="ambient"]')].find(
      (el) => (el as HTMLInputElement).dataset["pattern"] === "https://github.com/*",
    ) as HTMLInputElement;
    toggle.checked = true;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    expect(harness.storage.get("ambient-hosts")).toEqual(["https://github.com/*"]);
  });

  test("revoking page access switches the cue off for that host", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    await bootOptions();
    clickFor("revoke", "github.com");
    await flush();
    expect(harness.storage.get("ambient-hosts")).toEqual([]);
  });

  test("a revoke that failed leaves the preference alone", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    harness.permissionsRemove.mockResolvedValueOnce(false);
    await bootOptions();
    clickFor("revoke", "github.com");
    await flush();
    expect(harness.storage.get("ambient-hosts")).toEqual(["https://github.com/*"]);
  });

  test("unchecking it removes the pattern", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    await bootOptions();
    const toggle = [...document.querySelectorAll('[data-action="ambient"]')].find(
      (el) => (el as HTMLInputElement).dataset["pattern"] === "https://github.com/*",
    ) as HTMLInputElement;
    expect(toggle.checked).toBe(true);
    toggle.checked = false;
    toggle.dispatchEvent(new Event("change", { bubbles: true }));
    await flush();
    expect(harness.storage.get("ambient-hosts")).toEqual([]);
  });

  test("a toggle write issued immediately before a revoke is not lost", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    harness.grantedOrigins.add("https://gitlab.com/*");
    harness.storage.set("ambient-hosts", ["https://github.com/*"]);
    await bootOptions();

    // Delay the storage READ so the revoke's write can be requested before the
    // toggle's write lands — the interleaving that, without both call sites
    // sharing the ambientWrites chain, would drop one of the two edits.
    harness.storageGet.mockImplementation((key: string) => {
      const snapshot = harness.storage.get(key);
      return new Promise((r) => setTimeout(() => r({ [key]: snapshot }), 5));
    });

    // Fake timers make the delayed storageGet calls above — and everything
    // chained after them, including onSurfaceClick's own trailing
    // refreshSurfaces() re-read — settle on a virtual clock we advance
    // ourselves, rather than on a guessed real-time upper bound. That is what
    // makes the drain below exact instead of a wall-clock race against
    // afterEach's harness.restore() on a loaded runner.
    vi.useFakeTimers();
    try {
      const gitlabToggle = [...document.querySelectorAll('[data-action="ambient"]')].find(
        (el) => (el as HTMLInputElement).dataset["pattern"] === "https://gitlab.com/*",
      ) as HTMLInputElement;
      gitlabToggle.checked = true;
      gitlabToggle.dispatchEvent(new Event("change", { bubbles: true }));

      clickFor("revoke", "github.com");

      // Advances the virtual clock (and drains the microtasks interleaved with
      // it) well past every pending 5ms storageGet timer — however many hops
      // deep the chained writes and the trailing refreshSurfaces() turn out to
      // be — with no wall-clock cost and no timer left dangling for afterEach.
      await vi.advanceTimersByTimeAsync(1000);
    } finally {
      vi.useRealTimers();
    }

    expect(harness.storage.get("ambient-hosts")).toEqual(["https://gitlab.com/*"]);
  });
});

// The handlers are awaited directly here: a click drops their promise, so a test
// could not tell when the refused write was over.
describe("a write the browser's storage refuses", () => {
  test("does not stop the next site from being added", async () => {
    freshChrome();
    await bootOptions();
    select("surface-product").value = "jenkins";

    harness.storageSet.mockRejectedValueOnce(new Error("quota exceeded"));
    input("surface-origin").value = "https://one.example";
    await addSurface().catch(() => undefined);
    // Nothing was saved, so nothing claims to be and the address stays for a retry.
    expect(el("surface-status").textContent).not.toContain("Added");
    expect(input("surface-origin").value).toBe("https://one.example");

    input("surface-origin").value = "https://two.example";
    await addSurface();

    expect(harness.storage.get("origins")).toEqual([
      { origin: "https://two.example", product: "jenkins" },
    ]);
    expect(el("surface-status").textContent).toBe("Added https://two.example as Jenkins.");
  });

  test("does not stop the next cue toggle from being saved", async () => {
    freshChrome();
    harness.grantedOrigins.add("https://github.com/*");
    await bootOptions();
    const toggle = document.querySelector<HTMLInputElement>(
      '[data-action="ambient"][data-pattern="https://github.com/*"]',
    ) as HTMLInputElement;
    const change = { target: toggle } as unknown as Event;

    harness.storageSet.mockRejectedValueOnce(new Error("quota exceeded"));
    toggle.checked = true;
    await onAmbientChange(change).catch(() => undefined);
    expect(harness.storage.get("ambient-hosts")).toBeUndefined();

    await onAmbientChange(change);
    expect(harness.storage.get("ambient-hosts")).toEqual(["https://github.com/*"]);
  });
});
