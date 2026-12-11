// oxlint-disable effecttsgo/node-builtin-import -- Real Unix socket modes and lifetime must be tested on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, it } from "@effect/vitest";
import {
  connectDesktopBrowserSocket,
  writeDesktopBrowserSocket,
} from "@t3tools/shared/desktopBrowserSocket";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ServerConfig from "../config.ts";
import * as DesktopBrowserChannel from "./DesktopBrowserChannel.ts";

it.live.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "exposes the standalone channel only while a local desktop peer is connected",
  () =>
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const directory = yield* Effect.acquireRelease(
        Effect.promise(() => NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-b-"))),
        (directory) =>
          Effect.promise(() => NodeFSP.rm(directory, { recursive: true, force: true })),
      );
      const address = NodePath.join(directory, "desktop-browser.sock");
      yield* Effect.promise(() =>
        NodeFSP.writeFile(NodePath.join(directory, "enable-native-agent-browser"), "", {
          mode: 0o600,
        }),
      );
      const layers = Layer.mergeAll(
        ServerConfig.layer({ ...config, stateDir: directory, host: "127.0.0.1" }),
        Layer.succeed(HostProcess.Platform, "darwin"),
        Layer.succeed(HostProcess.Environment, {}),
      );
      yield* Effect.gen(function* () {
        const channel = yield* DesktopBrowserChannel.DesktopBrowserChannel;
        expect(channel.available).toBe(false);
        const socket = yield* Effect.acquireRelease(
          Effect.promise(() => connectDesktopBrowserSocket(address)),
          (socket) => Effect.sync(() => socket.destroy()),
        );
        const key = { threadId: "thread", tabId: "tab" };
        const encoded = Buffer.from(JSON.stringify({ type: "attached", ...key }) + "\n");
        yield* Effect.promise(() => writeDesktopBrowserSocket(socket, encoded));
        expect(yield* channel.awaitAttached(key, "2 seconds")).toBe(true);
        expect(channel.available).toBe(true);

        const detached = yield* Stream.runHead(channel.detached).pipe(Effect.forkChild);
        const command = new Promise<Buffer>((resolve) => socket.once("data", resolve));
        yield* channel.turn(key.threadId, true);
        expect(JSON.parse((yield* Effect.promise(() => command)).toString())).toEqual({
          type: "turn",
          threadId: key.threadId,
          active: true,
        });
        socket.destroy();
        expect((yield* Fiber.join(detached).pipe(Effect.timeout("2 seconds")))._tag).toBe("Some");
        expect(yield* channel.isAttached(key)).toBe(false);
        expect(channel.available).toBe(false);

        const reconnected = yield* Effect.acquireRelease(
          Effect.promise(() => connectDesktopBrowserSocket(address)),
          (socket) => Effect.sync(() => socket.destroy()),
        );
        yield* Effect.promise(() => writeDesktopBrowserSocket(reconnected, encoded));
        expect(yield* channel.awaitAttached(key, "2 seconds")).toBe(true);
      }).pipe(Effect.provide(DesktopBrowserChannel.layer.pipe(Layer.provide(layers))));
    }).pipe(
      Effect.scoped,
      Effect.provide(
        ServerConfig.layerTest(process.cwd(), { prefix: "desktop-socket-channel-" }).pipe(
          Layer.provide(NodeServices.layer),
        ),
      ),
    ),
);
