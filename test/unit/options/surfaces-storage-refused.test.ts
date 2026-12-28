// @vitest-environment jsdom
// Recognised surfaces when the browser's storage refuses a read or a write: the page says so,
// and shows what is stored instead of the change that was not made.

import "../../../src/options/options.ts";
import { describe, expect, test } from "vitest";
import {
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

const GITHUB = "https://github.com/*";
const JENKINS = { origin: "https://corp.example/jenkins", product: "jenkins" };

function refuseNextWrite(): void {
  harness.storageSet.mockRejectedValueOnce(new Error("quota exceeded"));
}

function cueFor(pattern: string): HTMLInputElement {
  const box = document.querySelector<HTMLInputElement>(
    `[data-action="ambient"][data-pattern="${pattern}"]`,
  );
  if (box === null) throw new Error(`no cue toggle for ${pattern}`);
  return box;
}

async function setCue(pattern: string, on: boolean): Promise<void> {
  const box = cueFor(pattern);
  box.checked = on;
  box.dispatchEvent(new Event("change", { bubbles: true }));
  await flush();
}

describe("a change the browser's storage refuses", () => {
  test("adding a site: the status says so, and the address stays for another try", async () => {
    freshChrome();
    await bootOptions();
    input("surface-origin").value = JENKINS.origin;
    select("surface-product").value = JENKINS.product;

    refuseNextWrite();
    button("surface-add").click();
    await flush();

    expect(el("surface-status").textContent).toBe("Couldn't save that site — please try again.");
    expect(input("surface-origin").value).toBe(JENKINS.origin);
    expect(el("surface-list").textContent).not.toContain(JENKINS.origin);

    button("surface-add").click();
    await flush();

    expect(harness.storage.get("origins")).toEqual([JENKINS]);
    expect(el("surface-status").textContent).toBe(`Added ${JENKINS.origin} as Jenkins.`);
  });

  test("removing a site: the status says so, and its row stays", async () => {
    freshChrome();
    harness.storage.set("origins", [JENKINS]);
    await bootOptions();

    refuseNextWrite();
    clickFor("remove", JENKINS.origin);
    await flush();

    expect(el("surface-status").textContent).toBe("Couldn't remove that site — please try again.");
    expect(el("surface-list").textContent).toContain(JENKINS.origin);

    clickFor("remove", JENKINS.origin);
    await flush();

    expect(harness.storage.get("origins")).toEqual([]);
    expect(el("surface-status").textContent).toBe("");
  });

  test("switching a cue on: the status says so, and the box goes back", async () => {
    freshChrome();
    harness.grantedOrigins.add(GITHUB);
    await bootOptions();

    refuseNextWrite();
    await setCue(GITHUB, true);

    expect(el("surface-status").textContent).toBe("Couldn't save that change — please try again.");
    expect(cueFor(GITHUB).checked).toBe(false);

    await setCue(GITHUB, true);

    expect(harness.storage.get("ambient-hosts")).toEqual([GITHUB]);
    expect(cueFor(GITHUB).checked).toBe(true);
    expect(el("surface-status").textContent).toBe("");
  });

  test("revoking page access: the access is gone, and the status names what was not saved", async () => {
    freshChrome();
    harness.grantedOrigins.add(GITHUB);
    harness.storage.set("ambient-hosts", [GITHUB]);
    await bootOptions();

    refuseNextWrite();
    clickFor("revoke", "github.com");
    await flush();

    expect(harness.grantedOrigins.has(GITHUB)).toBe(false);
    expect(el("surface-status").textContent).toBe(
      "Page access was revoked, but the change to “Surface automatically” couldn't be saved.",
    );
    // The row repaints all the same: it offers the access again, and no cue without it.
    expect(() => clickFor("grant", "github.com")).not.toThrow();
    expect(cueFor(GITHUB).checked).toBe(false);
  });
});

describe("sites that cannot be read", () => {
  test("are not shown as none", async () => {
    freshChrome();
    harness.grantedOrigins.add(GITHUB);
    harness.storageGet.mockRejectedValue(new Error("storage is locked"));
    await bootOptions();

    expect(el("surface-status").textContent).toBe(
      "Couldn't read your sites — please reload this page.",
    );
    expect(el("surface-list").childNodes).toHaveLength(0);
    expect(el("trust-hosts").textContent).toBe("unknown, because your sites couldn't be read");
  });

  test("after a revoke are not shown as they were", async () => {
    freshChrome();
    harness.grantedOrigins.add(GITHUB);
    await bootOptions();
    expect(el("trust-hosts").textContent).toBe("github.com");

    // The revoke's own write reads the stored cues first; what fails is the read after it.
    harness.storageSet.mockImplementationOnce(async () => {
      harness.storageGet.mockRejectedValue(new Error("storage is locked"));
    });
    clickFor("revoke", "github.com");
    await flush();

    expect(harness.grantedOrigins.has(GITHUB)).toBe(false);
    expect(el("surface-status").textContent).toBe(
      "Couldn't read your sites — please reload this page.",
    );
    expect(el("trust-hosts").textContent).toBe("unknown, because your sites couldn't be read");
  });

  test("once are read again, and the status no longer asks for a reload", async () => {
    freshChrome();
    harness.grantedOrigins.add(GITHUB);
    await bootOptions();

    harness.storageSet.mockImplementationOnce(async () => {
      harness.storageGet.mockRejectedValueOnce(new Error("storage is locked"));
    });
    clickFor("revoke", "github.com");
    await flush();

    expect(harness.grantedOrigins.has(GITHUB)).toBe(false);
    expect(el("surface-status").textContent).toBe("");
    expect(el("trust-hosts").textContent).toBe("no sites yet");
  });
});
