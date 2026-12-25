// @vitest-environment jsdom
// The saved copy's tags in the tag box, and what a clip then says about tags.

import "../../../src/popup/popup.ts";
import { describe, expect, test, vi } from "vitest";
import {
  click,
  confirmPreview,
  harness,
  rebootWith,
  stubCapture,
  usePopupHooks,
} from "./harness.ts";
import { chipLabels, tagsInput, typeTags } from "./tag-fields.ts";

usePopupHooks();

/** Boots a popup whose lookup answers with these saved tags. */
async function bootWithSaved(savedTags: string[] | undefined): Promise<void> {
  harness.sendMessage.mockImplementation(async (m: { kind: string }) => {
    if (m.kind === "clip-lookup") {
      return { kind: "clip-lookup", state: "none", ...(savedTags ? { savedTags } : {}) };
    }
    if (m.kind === "clip") return { kind: "clip", ok: true, status: "updated", bookmarked: false };
    return undefined;
  });
  await rebootWith();
  await new Promise((r) => setTimeout(r, 0));
}

/** Clips the page and answers with what was sent. */
async function clipPage(): Promise<Record<string, unknown>> {
  const before = clips().length;
  stubCapture();
  click("clip-page");
  await confirmPreview();
  await vi.waitFor(() => expect(clips()).toHaveLength(before + 1));
  await new Promise((r) => setTimeout(r, 0));
  return clips().at(-1) ?? {};
}

function clips(): Array<Record<string, unknown>> {
  return harness.sendMessage.mock.calls
    .map((c) => c[0] as Record<string, unknown>)
    .filter((m) => m["kind"] === "clip");
}

describe("the saved copy's tags", () => {
  test("are shown, still leave room for a suggestion, and are sent back", async () => {
    harness.storage.set("tag-history", { v: 1, tags: ["billing", "oncall"] });
    await bootWithSaved(["billing", "postgres"]);
    expect(tagsInput().value).toBe("billing, postgres, ");
    await vi.waitFor(() => expect(chipLabels()).toEqual(["oncall"]));
    expect((await clipPage())["tags"]).toEqual(["billing", "postgres"]);
  });

  test("an emptied box removes them", async () => {
    await bootWithSaved(["billing"]);
    typeTags("");
    expect((await clipPage())["tags"]).toEqual([]);
  });

  test("an empty box that never showed any names none, so the gateway keeps them", async () => {
    await bootWithSaved(undefined);
    expect("tags" in (await clipPage())).toBe(false);
  });

  test("tags saved from this popup can be removed in it too", async () => {
    await bootWithSaved(undefined);
    typeTags("new");
    expect((await clipPage())["tags"]).toEqual(["new"]);
    typeTags("");
    expect((await clipPage())["tags"]).toEqual([]);
  });

  test("something typed before the lookup answers is kept, once", async () => {
    let answer: (v: unknown) => void = () => undefined;
    harness.sendMessage.mockImplementation((m: { kind: string }) =>
      m.kind === "clip-lookup"
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : Promise.resolve(undefined),
    );
    await rebootWith();
    typeTags("postgres, on");
    answer({ kind: "clip-lookup", state: "none", savedTags: ["billing", "postgres"] });
    await vi.waitFor(() => expect(tagsInput().value).toBe("billing, postgres, on"));
  });
});
