// test/unit/capture-shape-pref.test.ts
import { afterEach, describe, expect, test } from "vitest";
import { getCaptureShape, setCaptureShape } from "../../src/background/capture-shape-pref.ts";
import { installChromeStub } from "./chrome-stub.ts";

afterEach(() => {
  (globalThis as unknown as { chrome?: unknown }).chrome = undefined;
});

describe("capture-shape-pref", () => {
  test("defaults to readable when nothing is stored", async () => {
    installChromeStub();
    expect(await getCaptureShape()).toBe("readable");
  });

  test("full persists under the capture-shape key", async () => {
    const stub = installChromeStub();
    await setCaptureShape("full");
    expect(await getCaptureShape()).toBe("full");
    expect(stub.storage.get("capture-shape")).toBe("full");
  });

  test("switching back to readable persists", async () => {
    installChromeStub({ storage: { "capture-shape": "full" } });
    await setCaptureShape("readable");
    expect(await getCaptureShape()).toBe("readable");
  });

  test.each(["FULL", "", 0, true, null, { shape: "full" }])(
    "any other stored value (%j) reads as readable",
    async (stored) => {
      installChromeStub({ storage: { "capture-shape": stored } });
      expect(await getCaptureShape()).toBe("readable");
    },
  );
});
