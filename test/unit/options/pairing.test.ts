// @vitest-environment jsdom
// Pairing and unpairing, and what the connection panel shows for each.

import "../../../src/options/options.ts";
import { describe, expect, test } from "vitest";
import type { PairResponse } from "../../../src/shared/messages.ts";
import {
  boot,
  bootOptions,
  button,
  el,
  flush,
  freshChrome,
  harness,
  input,
  paired,
  unpaired,
  useOptionsHooks,
} from "./harness.ts";

useOptionsHooks();

describe("options: initial load / refreshConnection", () => {
  test("unpaired: stage 1 is active, stage 2 is locked", async () => {
    await boot(unpaired);

    expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "connection-status" });
    expect(el("stage-connect").dataset["state"]).toBe("active");
    expect(el("stage-connection").dataset["state"]).toBe("locked");
    expect(el("health-line").textContent).toBe("Not paired.");
  });

  test("paired: stage 1 is done, stage 2 is active, with label/origin/paired-since", async () => {
    await boot(paired);

    expect(el("stage-connect").dataset["state"]).toBe("done");
    expect(el("stage-connection").dataset["state"]).toBe("active");
    expect(el("connection-status").textContent).toBe('Paired as "MacBook".');
    expect(el("health-line").textContent).toBe(
      'Connected to http://127.0.0.1:7474 as "MacBook", since Jun 27, 2026.',
    );
  });
});

describe("pair()", () => {
  test("empty origin/code shows a validation status without sending a request", async () => {
    await boot();
    input("origin").value = "";
    input("code").value = "";
    harness.sendMessage.mockClear();

    button("pair").click();
    await flush();

    expect(el("pairing-status").textContent).toBe(
      "Enter both the gateway URL and the pairing code.",
    );
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  test("a gateway URL with anything after the address is refused with the address to type, and nothing is sent", async () => {
    for (const [typed, address] of [
      ["http://127.0.0.1:7474/v1/health", "http://127.0.0.1:7474"],
      ["http://localhost:7474/?x=1", "http://localhost:7474"],
      ["http://127.0.0.1:7474/#top", "http://127.0.0.1:7474"],
    ] as const) {
      await boot(unpaired);
      input("origin").value = typed;
      input("code").value = "429173";
      harness.sendMessage.mockClear();

      button("pair").click();
      await flush();

      expect(el("pairing-status").textContent).toBe(
        `Enter only the gateway's address, with nothing after it: ${address}`,
      );
      expect(harness.sendMessage).not.toHaveBeenCalled();
    }
  });

  test('an address with no http scheme is left to the pairing answer, never answered with "null"', async () => {
    // `localhost:7474` parses as scheme `localhost:` and path `7474`, with an origin of "null".
    for (const typed of ["localhost:7474", "127.0.0.1:7474/v1/health", "ftp://127.0.0.1/x"]) {
      await boot(unpaired);
      input("origin").value = typed;
      input("code").value = "429173";
      harness.sendMessage.mockClear();

      button("pair").click();
      await flush();

      expect(el("pairing-status").textContent ?? "").not.toContain("null");
      expect(el("pairing-status").textContent ?? "").not.toContain("Enter only the gateway");
      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "pair",
        origin: typed,
        code: "429173",
      });
    }
  });

  test("a bare address, with or without a trailing slash, is sent as typed", async () => {
    for (const typed of ["http://127.0.0.1:7474", "http://127.0.0.1:7474/"]) {
      await boot(unpaired);
      input("origin").value = typed;
      input("code").value = "429173";
      harness.sendMessage.mockClear();

      button("pair").click();
      await flush();

      expect(harness.sendMessage).toHaveBeenCalledWith({
        kind: "pair",
        origin: typed,
        code: "429173",
      });
    }
  });

  test("successful pair clears the code, clears status, and refreshes to the paired panel", async () => {
    await boot(unpaired);
    input("origin").value = "http://127.0.0.1:7474";
    input("code").value = "429173";
    const pairOk: PairResponse = { kind: "pair", ok: true, label: "MacBook" };
    harness.sendMessage.mockImplementation(async (req: unknown) => {
      const kind = (req as { kind?: unknown }).kind;
      return kind === "pair" ? pairOk : paired;
    });

    button("pair").click();
    await flush();

    expect(harness.sendMessage).toHaveBeenCalledWith({
      kind: "pair",
      origin: "http://127.0.0.1:7474",
      code: "429173",
    });
    expect(input("code").value).toBe("");
    expect(el("pairing-status").textContent).toBe("");
    expect(el("stage-connection").dataset["state"]).toBe("active");
    expect(el("connection-status").textContent).toBe('Paired as "MacBook".');
  });

  test("pairing_failed shows the mapped error status", async () => {
    await boot();
    input("origin").value = "http://127.0.0.1:7474";
    input("code").value = "000000";
    const fail: PairResponse = { kind: "pair", ok: false, reason: "pairing_failed" };
    harness.sendMessage.mockResolvedValue(fail);

    button("pair").click();
    await flush();

    expect(el("pairing-status").textContent).toBe(
      "Code wrong or expired — run `nimbus clip pair` again.",
    );
  });

  test("bad_origin, unreachable, and server_error map to their own status text", async () => {
    for (const [reason, message] of [
      ["bad_origin", "Enter a 127.0.0.1 / localhost URL."],
      ["unreachable", "Can't reach Nimbus — is the gateway running?"],
      ["server_error", "Nimbus had an error during pairing."],
    ] as const) {
      await boot();
      input("origin").value = "http://127.0.0.1:7474";
      input("code").value = "000000";
      harness.sendMessage.mockResolvedValue({ kind: "pair", ok: false, reason });

      button("pair").click();
      await flush();

      expect(el("pairing-status").textContent).toBe(message);
      harness.restore();
    }
  });

  test("an unmapped reason falls back to a generic 'Pairing failed.' message", async () => {
    await boot();
    input("origin").value = "http://127.0.0.1:7474";
    input("code").value = "000000";
    harness.sendMessage.mockResolvedValue({
      kind: "pair",
      ok: false,
      reason: "some_unmapped_reason",
    });

    button("pair").click();
    await flush();

    expect(el("pairing-status").textContent).toBe("Pairing failed.");
  });

  test("an unexpected response shape sets an 'Unexpected response.' status", async () => {
    await boot();
    input("origin").value = "http://127.0.0.1:7474";
    input("code").value = "000000";
    harness.sendMessage.mockResolvedValue({ not: "a pair response" });

    button("pair").click();
    await flush();

    expect(el("pairing-status").textContent).toBe("Unexpected response.");
  });

  test("sendMessage rejecting recovers the status to a retry-able message", async () => {
    await boot();
    input("origin").value = "http://127.0.0.1:7474";
    input("code").value = "000000";
    harness.sendMessage.mockRejectedValue(new Error("channel closed"));

    button("pair").click();
    await flush();

    expect(el("pairing-status").textContent).toBe(
      "Couldn't reach the extension — please try again.",
    );
  });
});

describe("onUnpairClick() / disarmUnpair()", () => {
  test("first click arms confirmation without sending a request", async () => {
    await boot(paired);
    harness.sendMessage.mockClear();

    button("unpair").click();
    await flush();

    expect(button("unpair").textContent).toBe("Click again to confirm unpair");
    expect(button("unpair-cancel").hidden).toBe(false);
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  test("second click confirms: sends unpair and re-renders the unpaired panel", async () => {
    await boot(paired);
    button("unpair").click();
    await flush();
    harness.sendMessage.mockResolvedValue(unpaired);

    button("unpair").click();
    await flush();

    expect(harness.sendMessage).toHaveBeenCalledWith({ kind: "unpair" });
    expect(el("stage-connect").dataset["state"]).toBe("active");
    expect(el("stage-connection").dataset["state"]).toBe("locked");
    expect(button("unpair").textContent).toBe("Unpair this browser");
    // Nothing is left to unpair, so the button is not offered again.
    expect(button("unpair").disabled).toBe(true);
    expect(button("unpair-cancel").hidden).toBe(true);
    expect(button("unpair-cancel").disabled).toBe(false);
  });

  test("Unpair is offered only while this browser is paired", async () => {
    await boot(unpaired);
    expect(button("unpair").disabled).toBe(true);
    button("unpair").click();
    await flush();
    expect(button("unpair").textContent).toBe("Unpair this browser");
    expect(harness.sendMessage).not.toHaveBeenCalledWith({ kind: "unpair" });

    await boot(paired);
    expect(button("unpair").disabled).toBe(false);
  });

  test("cancel disarms without sending a request", async () => {
    await boot(paired);
    button("unpair").click();
    await flush();
    harness.sendMessage.mockClear();

    button("unpair-cancel").click();
    await flush();

    expect(button("unpair").textContent).toBe("Unpair this browser");
    expect(button("unpair-cancel").hidden).toBe(true);
    expect(harness.sendMessage).not.toHaveBeenCalled();
  });

  test("sendMessage rejecting on confirm disarms and re-enables buttons, leaving the paired panel as-is", async () => {
    await boot(paired);
    button("unpair").click();
    await flush();
    harness.sendMessage.mockRejectedValue(new Error("channel closed"));

    button("unpair").click();
    await flush();

    expect(button("unpair").textContent).toBe("Unpair this browser");
    expect(button("unpair").disabled).toBe(false);
    expect(button("unpair-cancel").hidden).toBe(true);
    expect(button("unpair-cancel").disabled).toBe(false);
    // renderConnection was never reached — the paired panel is untouched.
    expect(el("stage-connection").dataset["state"]).toBe("active");
  });
});

describe("refreshConnection failure", () => {
  test("a rejecting connection-status leaves the shipped locked defaults, rather than throwing", async () => {
    freshChrome();
    harness.sendMessage.mockRejectedValue(new Error("channel closed"));
    await bootOptions();

    expect(el("stage-connection").dataset["state"]).toBeUndefined();
    expect(el("stage-sites").dataset["state"]).toBeUndefined();
  });
});
