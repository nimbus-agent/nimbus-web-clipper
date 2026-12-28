// @vitest-environment jsdom
// Two refreshes of the recognised surfaces that overlap: the newest one decides what the page shows.

import "../../../src/options/options.ts";
import { expect, test } from "vitest";
import { refreshSurfaces } from "../../../src/options/options/surfaces-section.ts";
import { boot, clickFor, el, flush, harness, useOptionsHooks } from "./harness.ts";

useOptionsHooks();

test("a refresh that ends late does not put an old list back", async () => {
  await boot();
  let answer: (granted: boolean) => void = () => undefined;
  harness.permissionsContains.mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        answer = resolve;
      }),
  );
  const older = refreshSurfaces();
  await flush();

  harness.grantedOrigins.add("https://github.com/*");
  await refreshSurfaces();
  expect(el("trust-hosts").textContent).toBe("github.com");

  answer(false);
  await older;
  expect(el("trust-hosts").textContent).toBe("github.com");
  expect(() => clickFor("revoke", "github.com")).not.toThrow();
});

test("a refresh that fails late does not hide the list that was read after it", async () => {
  await boot();
  let refuse: (reason: Error) => void = () => undefined;
  harness.storageGet.mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        refuse = reject;
      }),
  );
  const older = refreshSurfaces();
  await flush();
  await refreshSurfaces();

  refuse(new Error("storage is locked"));
  await older;
  expect(el("surface-status").textContent).toBe("");
  expect(el("trust-hosts").textContent).toBe("no sites yet");
});
