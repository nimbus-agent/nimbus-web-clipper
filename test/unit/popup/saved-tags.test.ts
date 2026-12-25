// @vitest-environment jsdom
// The saved copy's tags in the tag box, and what a clip then says about tags.

import "../../../src/popup/popup.ts";
import { describe, expect, test, vi } from "vitest";
import {
  ARTICLE_CAPTURE,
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
  stubCapture();
  return clipWith("clip-page");
}

/** Clips a selection and answers with what was sent. */
async function clipSelection(): Promise<Record<string, unknown>> {
  harness.executeScript
    .mockResolvedValueOnce([{ result: "text/html" }])
    .mockResolvedValueOnce([{ result: undefined }])
    .mockResolvedValueOnce([{ result: { ...ARTICLE_CAPTURE, mode: "selection" } }]);
  return clipWith("clip-selection");
}

async function clipWith(button: string): Promise<Record<string, unknown>> {
  const before = clips().length;
  click(button);
  await confirmPreview();
  await vi.waitFor(() => expect(clips()).toHaveLength(before + 1));
  await new Promise((r) => setTimeout(r, 0));
  return clips().at(-1) ?? {};
}

/** Boots a popup whose lookup answers only when told to; clips are saved at once. */
async function bootWithSlowLookup(): Promise<(savedTags: string[]) => void> {
  let resolveLookup: (v: unknown) => void = () => undefined;
  harness.sendMessage.mockImplementation((m: { kind: string }) => {
    if (m.kind === "clip-lookup") {
      return new Promise((resolve) => {
        resolveLookup = resolve;
      });
    }
    return Promise.resolve(
      m.kind === "clip"
        ? { kind: "clip", ok: true, status: "updated", bookmarked: false }
        : undefined,
    );
  });
  await rebootWith();
  await new Promise((r) => setTimeout(r, 0));
  return (savedTags) => resolveLookup({ kind: "clip-lookup", state: "none", savedTags });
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

  test("a selection's tags say nothing about the page copy's", async () => {
    await bootWithSaved(undefined);
    typeTags("new");
    expect((await clipSelection())["tags"]).toEqual(["new"]);
    typeTags("");
    expect("tags" in (await clipPage())).toBe(false);
  });

  test("arriving during a preview, they wait for Cancel", async () => {
    const answer = await bootWithSlowLookup();
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(tagsInput().disabled).toBe(true));
    answer(["billing"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(tagsInput().value).toBe("");
    click("preview-cancel");
    expect(tagsInput().value).toBe("billing, ");
  });

  test("arriving after a clip replaced them, they are out of date", async () => {
    const answer = await bootWithSlowLookup();
    typeTags("new");
    expect((await clipPage())["tags"]).toEqual(["new"]);
    answer(["billing"]);
    await new Promise((r) => setTimeout(r, 0));
    expect(tagsInput().value).toBe("new");
  });

  test("arriving during a preview that is then sent with new tags, they are out of date", async () => {
    const answer = await bootWithSlowLookup();
    typeTags("new");
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(tagsInput().disabled).toBe(true));
    answer(["billing"]);
    await new Promise((r) => setTimeout(r, 0));
    click("preview-confirm");
    await vi.waitFor(() => expect(clips()).toHaveLength(1));
    await new Promise((r) => setTimeout(r, 0));
    expect(tagsInput().value).toBe("new");
  });

  test("arriving during a preview that is then sent with no tags, they are shown", async () => {
    const answer = await bootWithSlowLookup();
    stubCapture();
    click("clip-page");
    await vi.waitFor(() => expect(tagsInput().disabled).toBe(true));
    answer(["billing"]);
    await new Promise((r) => setTimeout(r, 0));
    click("preview-confirm");
    await vi.waitFor(() => expect(tagsInput().value).toBe("billing, "));
  });
});
