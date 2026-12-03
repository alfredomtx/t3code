import * as NodeStream from "@effect/platform-node/NodeStream";
import {
  connectDesktopBrowserSocket,
  DESKTOP_BROWSER_SOCKET_ENV,
  DesktopBrowserSocketError,
  optedInDesktopBrowserSocket,
  writeDesktopBrowserSocket,
} from "@t3tools/shared/desktopBrowserSocket";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as Schedule from "effect/Schedule";
import * as Stream from "effect/Stream";
import * as Ndjson from "effect/encoding/Ndjson";

import * as DesktopEnvironment from "../app/DesktopEnvironment.ts";
import * as DesktopBrowserHost from "./DesktopBrowserHost.ts";

export const standaloneDesktopBrowserAddress = Effect.gen(function* () {
  const platform = yield* HostProcess.Platform;
  if (platform !== "darwin") return undefined;
  const env = yield* HostProcess.Environment;
  const desktop = yield* DesktopEnvironment.DesktopEnvironment;
  return (
    env[DESKTOP_BROWSER_SOCKET_ENV] ??
    (yield* Effect.promise(() => optedInDesktopBrowserSocket(desktop.stateDir)))
  );
});

export const runStandaloneDesktopBrowser = Effect.gen(function* () {
  const address = yield* standaloneDesktopBrowserAddress;
  if (address === undefined) return;
  const host = yield* DesktopBrowserHost.DesktopBrowserHost;
  const session = Effect.scoped(
    Effect.gen(function* () {
      const socket = yield* Effect.acquireRelease(
        Effect.tryPromise({
          try: () => connectDesktopBrowserSocket(address),
          catch: (cause) => new DesktopBrowserSocketError({ cause }),
        }),
        (socket) => Effect.sync(() => socket.destroy()),
      );
      const commands = NodeStream.fromReadable<Uint8Array, DesktopBrowserSocketError>({
        evaluate: () => socket,
        closeOnDone: true,
        onError: (cause) => new DesktopBrowserSocketError({ cause }),
      }).pipe(
        Stream.pipeThroughChannel(Ndjson.decode({ ignoreEmptyLines: true })),
        Stream.runForEach((message) => host.handleCommandLine(JSON.stringify(message))),
      );
      const events = host.events.pipe(
        Stream.runForEach((bytes) =>
          Effect.tryPromise({
            try: () => writeDesktopBrowserSocket(socket, bytes),
            catch: (cause) => new DesktopBrowserSocketError({ cause }),
          }),
        ),
      );
      yield* Effect.raceFirst(commands, events);
    }),
  );
  yield* session.pipe(Effect.ignore, Effect.repeat(Schedule.spaced("2 seconds")));
});
