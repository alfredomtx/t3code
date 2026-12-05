import type { ServerUpdateState } from "@t3tools/client-runtime/state/server";
import { beforeEach, describe, expect, it, vi } from "vite-plus/test";

const branding = vi.hoisted(() => ({ APP_VERSION: "0.0.34", APP_BASE_NAME: "T3 Code" }));
vi.mock("./branding", () => branding);

import { APP_VERSION } from "./branding";
import {
  dismissServerUpdateFailure,
  isServerUpdateFailureDismissed,
  manualServerUpdateCommand,
  resolveVersionMismatch,
  serverVersionForAppVersion,
} from "./versionSkew";

const MISMATCH_HINT =
  "Version mismatch. Try syncing the client and server to the same T3 Code version.";

describe("versionSkew", () => {
  it("updates only the proven install and safely quotes its paths", () => {
    expect(manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/node" })).toBe(
      "npm install --global --prefix '/opt/node' t3@0.0.45",
    );
    expect(
      manualServerUpdateCommand("0.0.45", { kind: "npm-global", prefix: "/opt/maria's node" }),
    ).toBe("npm install --global --prefix '/opt/maria'\\''s node' t3@0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "t3",
        baseDir: "/home/u/.t3",
      }),
    ).toBe("'t3' update --base-dir '/home/u/.t3' 0.0.45");
    expect(
      manualServerUpdateCommand("0.0.45", {
        kind: "t3-launcher",
        launcher: "/opt/maria's bin/t3",
        baseDir: "/data/t3 home",
      }),
    ).toBe("'/opt/maria'\\''s bin/t3' update --base-dir '/data/t3 home' 0.0.45");
  });
  beforeEach(() => {
    branding.APP_VERSION = "0.0.34";
    branding.APP_BASE_NAME = "T3 Code";
  });

  it("does not dismiss an update that is still running", () => {
    const running = {
      status: "running",
      stage: "resuming",
      fromVersion: "0.0.33",
      targetVersion: "0.0.34",
    } as const satisfies ServerUpdateState;

    dismissServerUpdateFailure(running);

    expect(isServerUpdateFailureDismissed(running)).toBe(false);
  });

  it("keeps official app versions unchanged", () => {
    expect(serverVersionForAppVersion("0.1.1-nightly.20261020.3438")).toBe(
      "0.1.1-nightly.20261020.3438",
    );
  });

  it("decodes Personal app revisions without changing stable or development versions", () => {
    branding.APP_BASE_NAME = "T3 Code Personal";
    for (const revision of [1, 3, 999]) {
      expect(serverVersionForAppVersion(`0.1.1-nightly.20261020.${3438000 + revision}`)).toBe(
        "0.1.1-nightly.20261020.3438",
      );
    }
    expect(serverVersionForAppVersion("0.1.1")).toBe("0.1.1");
    expect(serverVersionForAppVersion("dev")).toBe("dev");
  });

  it("targets the official nightly behind a Personal app version", () => {
    branding.APP_BASE_NAME = "T3 Code Personal";
    branding.APP_VERSION = "0.1.1-nightly.20261020.3438003";
    expect(resolveVersionMismatch("0.1.1-nightly.20261020.3411")?.clientVersion).toBe(
      "0.1.1-nightly.20261020.3438",
    );
    expect(resolveVersionMismatch("0.1.1-nightly.20261020.3438")).toBeNull();
  });

  it("does not warn when versions match", () => {
    expect(resolveVersionMismatch(APP_VERSION)).toBeNull();
  });

  it("returns a mismatch when the server is behind the client", () => {
    expect(resolveVersionMismatch("0.0.33")).toEqual({
      clientVersion: "0.0.34",
      serverVersion: "0.0.33",
      hint: MISMATCH_HINT,
    });
  });

  it("does not warn when the server is ahead of the client", () => {
    expect(resolveVersionMismatch("0.0.35")).toBeNull();
    expect(resolveVersionMismatch("9.9.9")).toBeNull();
  });

  it.each(["0.0.34-nightly.20260823.1124"])(
    "warns when nightly server %s is behind a nightly client on the same release",
    (serverVersion) => {
      branding.APP_VERSION = "0.0.34-nightly.20260824.1125";

      expect(resolveVersionMismatch(serverVersion)).toEqual({
        clientVersion: "0.0.34-nightly.20260824.1125",
        serverVersion,
        hint: MISMATCH_HINT,
      });
    },
  );
});
