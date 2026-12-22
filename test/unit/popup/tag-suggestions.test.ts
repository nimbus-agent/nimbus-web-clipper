// @vitest-environment jsdom
// The chips offering remembered tags.

import "../../../src/popup/popup.ts";
import { beforeEach, describe, expect, test, vi } from "vitest";
import {
  click,
  FIXTURE,
  harness,
  previewSection,
  rebootWith,
  stubCapture,
  usePopupHooks,
} from "./harness.ts";
import { chipLabels, suggestionBox, tagsInput, typeTags } from "./tag-fields.ts";

usePopupHooks();

describe("tag suggestion chips", () => {
  beforeEach(() => {
    harness.storage.set("tag-history", { v: 1, tags: ["runbook", "Runway", "oncall"] });
  });

  test("shows the remembered tags, most recent first", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toEqual(["runbook", "Runway", "oncall"]));
    expect(suggestionBox().hidden).toBe(false);
  });

  test("stays hidden with an empty history", async () => {
    harness.storage.delete("tag-history");
    await rebootWith();
    await new Promise((r) => setTimeout(r, 10));
    expect(suggestionBox().hidden).toBe(true);
    expect(chipLabels()).toEqual([]);
  });

  test("a failed history read leaves it hidden", async () => {
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "tag-history") {
        throw new Error("storage down");
      }
      return { [key]: harness.storage.get(key) };
    });
    await rebootWith();
    await new Promise((r) => setTimeout(r, 10));
    expect(suggestionBox().hidden).toBe(true);
  });

  test("clicking the fieldset itself, not a chip, leaves the field alone", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    typeTags("keep");
    suggestionBox().dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(tagsInput().value).toBe("keep");
  });

  test("typing narrows the chips and hides them when nothing matches", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    typeTags("Run");
    expect(chipLabels()).toEqual(["runbook", "Runway"]);
    typeTags("zzz");
    expect(suggestionBox().hidden).toBe(true);
  });

  test("clicking a chip completes the fragment, re-renders and focuses the field", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    typeTags("Run");
    suggestionBox().querySelector("button")?.click();
    expect(tagsInput().value).toBe("runbook, ");
    expect(chipLabels()).toEqual(["Runway", "oncall"]);
    expect(document.activeElement).toBe(tagsInput());
  });

  test("a chip rendered after a preview opened is disabled, then re-enabled", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "tag-history") {
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });
    try {
      await rebootWith();
      stubCapture();
      click("clip-page");
      await vi.waitFor(() => expect(previewSection().hidden).toBe(false));
      release();
      await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
      expect(suggestionBox().disabled).toBe(true);
      click("preview-cancel");
      await vi.waitFor(() => expect(suggestionBox().disabled).toBe(false));
    } finally {
      release();
    }
  });

  test("a read that resolves after a newer boot is discarded", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let reads = 0;
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key !== "tag-history") {
        return { [key]: harness.storage.get(key) };
      }
      reads += 1;
      if (reads === 1) {
        await gate;
        return { [key]: { v: 1, tags: ["stale"] } };
      }
      return { [key]: { v: 1, tags: ["fresh"] } };
    });
    try {
      await rebootWith();
      await rebootWith();
      await vi.waitFor(() => expect(chipLabels()).toEqual(["fresh"]));
      release();
      await gate;
      await vi.waitFor(() => expect(reads).toBe(2));
      await new Promise((r) => setTimeout(r, 0));
      expect(chipLabels()).toEqual(["fresh"]);
    } finally {
      release();
    }
  });

  test("a reboot clears the previous boot's chips while its read is pending", async () => {
    await rebootWith();
    await vi.waitFor(() => expect(chipLabels()).toHaveLength(3));
    harness.storageGet.mockImplementation(async (key: string) =>
      key === "tag-history" ? new Promise<never>(() => undefined) : { [key]: undefined },
    );
    await rebootWith();
    expect(suggestionBox().hidden).toBe(true);
    expect(chipLabels()).toEqual([]);
  });

  test("typing before the read resolves filters the late chips", async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    harness.storageGet.mockImplementation(async (key: string) => {
      if (key === "tag-history") {
        await gate;
      }
      return { [key]: harness.storage.get(key) };
    });
    try {
      await rebootWith();
      typeTags("on");
      expect(suggestionBox().hidden).toBe(true);
      release();
      await vi.waitFor(() => expect(chipLabels()).toEqual(["oncall"]));
    } finally {
      release();
    }
  });

  test("works when the fieldset is absent from the page", async () => {
    await rebootWith(FIXTURE.replace(/<fieldset id="tag-suggestions"[^>]*><\/fieldset>/, ""));
    typeTags("a");
    expect(document.getElementById("tag-suggestions")).toBeNull();
  });
});
