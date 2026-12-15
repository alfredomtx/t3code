// oxlint-disable effecttsgo/node-builtin-import -- Bridges Playwright's WebSocket transport to the desktop's fds.
/** Playwright needs a CDP WebSocket; the secret loopback endpoint relays desktop debugger frames over bootstrap fds. */
import * as NodeStream from "@effect/platform-node/NodeStream";
import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import {
  DesktopBrowserCommand,
  DesktopBrowserEvent,
  type DesktopBrowserCommand as DesktopBrowserCommandType,
  type PreviewAutomationLoadError,
} from "@t3tools/contracts";
import {
  DESKTOP_BROWSER_SOCKET_ENV,
  DesktopBrowserSocketError,
  listenOnDesktopBrowserSocket,
  optedInDesktopBrowserSocket,
  removeStaleDesktopBrowserSocket,
  writeDesktopBrowserSocket,
} from "@t3tools/shared/desktopBrowserSocket";
import * as NodePath from "node:path";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Ndjson from "effect/encoding/Ndjson";
import * as NodeCrypto from "node:crypto";
import * as NodeNet from "node:net";

import * as ServerConfig from "../config.ts";
import { writeAllToFileDescriptor } from "../resourceTelemetry/DesktopTelemetryReceiver.ts";

const decodeEvent = Schema.decodeUnknownEffect(DesktopBrowserEvent);
const encodeCommand = Schema.encodeEffect(Schema.fromJsonString(DesktopBrowserCommand));

export interface DesktopTabKey {
  readonly threadId: string;
  readonly tabId: string;
}

const keyOf = ({ threadId, tabId }: DesktopTabKey) => `${threadId}\u0000${tabId}`;

export class DesktopBrowserChannel extends Context.Service<
  DesktopBrowserChannel,
  {
    readonly available: boolean;
    /** Subscribe before checking so concurrent attaches cannot be missed. */
    readonly awaitAttached: (key: DesktopTabKey, timeout: Duration.Input) => Effect.Effect<boolean>;
    readonly detached: Stream.Stream<DesktopTabKey>;
    readonly attached: Stream.Stream<DesktopTabKey>;
    readonly isAttached: (key: DesktopTabKey) => Effect.Effect<boolean>;
    /** Whether a desktop window draws the tab on screen, which no streamed viewer counts. */
    readonly isShown: (key: DesktopTabKey) => boolean;
    /** Resolves true once the tab is shown, or false on timeout. */
    readonly awaitShown: (key: DesktopTabKey, timeout: Duration.Input) => Effect.Effect<boolean>;
    /** A load failure the desktop saw, possibly before the server connected to the tab. */
    readonly loadFailure: (key: DesktopTabKey) => PreviewAutomationLoadError | undefined;
    readonly endpoint: (key: DesktopTabKey) => Effect.Effect<string, never, Scope.Scope>;
    readonly pointer: (
      key: DesktopTabKey,
      pointer: { readonly phase: "move" | "click"; readonly x: number; readonly y: number },
    ) => Effect.Effect<void>;
    readonly viewerSize: (
      key: DesktopTabKey,
      size: { readonly width: number; readonly height: number } | null,
    ) => Effect.Effect<void>;
    /** Never fails. A failed write means a broken channel; the next backend starts with no turns. */
    readonly turn: (threadId: string, active: boolean) => Effect.Effect<void>;
  }
>()("t3/preview/DesktopBrowserChannel") {}

const makeChannel = Effect.fn("DesktopBrowserChannel.makeChannel")(function* <E>(
  writeLine: (line: string) => Effect.Effect<void, E>,
  available: () => boolean,
  connect: (
    read: (
      input: Stream.Stream<Uint8Array, Error>,
      disconnected: Effect.Effect<void>,
    ) => Effect.Effect<void>,
  ) => Effect.Effect<void, never, Scope.Scope>,
) {
  const changes = yield* PubSub.unbounded<{ key: DesktopTabKey; attached: boolean }>();
  const attachedTabs = new Map<string, DesktopTabKey>();
  // Missing reports protect desktop tabs until the renderer explicitly marks them hidden.
  const shownTabs = new Map<string, boolean>();
  const shownReports = yield* PubSub.unbounded<string>();
  const loadFailures = new Map<string, PreviewAutomationLoadError>();
  const inbound = new Map<string, Queue.Queue<string>>();
  const writeLock = yield* Semaphore.make(1);

  const command = (message: DesktopBrowserCommandType) =>
    writeLock.withPermits(1)(
      encodeCommand(message).pipe(
        Effect.flatMap((line) => writeLine(`${line}\n`)),
        Effect.catchCause((cause) =>
          Effect.logWarning("desktop browser command failed", { cause }),
        ),
      ),
    );

  const read = (input: Stream.Stream<Uint8Array, Error>, disconnected: Effect.Effect<void>) =>
    input.pipe(
      Stream.pipeThroughChannel(Ndjson.decode({ ignoreEmptyLines: true })),
      Stream.mapEffect((value) => decodeEvent(value).pipe(Effect.option)),
      Stream.runForEach((decoded) => {
        if (Option.isNone(decoded)) return Effect.void;
        const event = decoded.value;
        const key = { threadId: event.threadId, tabId: event.tabId };
        const id = keyOf(key);
        switch (event.type) {
          case "cdp": {
            const queue = inbound.get(id);
            return queue ? Queue.offer(queue, event.message).pipe(Effect.asVoid) : Effect.void;
          }
          case "attached":
            attachedTabs.set(id, key);
            return PubSub.publish(changes, { key, attached: true });
          case "loadFailed":
            loadFailures.set(id, {
              url: event.url.slice(0, 2048),
              code: event.code,
              description: event.description,
            });
            return Effect.void;
          case "detached": {
            attachedTabs.delete(id);
            shownTabs.delete(id);
            loadFailures.delete(id);
            const queue = inbound.get(id);
            return (queue ? Queue.shutdown(queue) : Effect.void).pipe(
              Effect.andThen(PubSub.publish(changes, { key, attached: false })),
            );
          }
          case "shown":
            shownTabs.set(id, event.shown);
            return event.shown ? PubSub.publish(shownReports, id) : Effect.void;
        }
      }),
      Effect.catchCause((cause) => Effect.logWarning("desktop browser channel stopped", { cause })),
      Effect.ensuring(
        Effect.gen(function* () {
          const detached = [...attachedTabs.values()];
          attachedTabs.clear();
          shownTabs.clear();
          loadFailures.clear();
          for (const key of detached) {
            const queue = inbound.get(keyOf(key));
            if (queue) yield* Queue.shutdown(queue);
            yield* PubSub.publish(changes, { key, attached: false });
          }
        }).pipe(Effect.ensuring(disconnected)),
      ),
    );

  yield* connect(read);

  const endpoint = Effect.fn("DesktopBrowserChannel.endpoint")(function* (key: DesktopTabKey) {
    const id = keyOf(key);
    const secret = NodeCrypto.randomBytes(24).toString("base64url");
    const server = yield* NodeSocketServer.makeWebSocket({
      host: "127.0.0.1",
      port: 0,
      path: `/${secret}`,
    }).pipe(Effect.orDie);
    const queue = yield* Queue.unbounded<string>();
    inbound.set(id, queue);
    // A detach before this registration shut down no queue, so check again.
    if (!attachedTabs.has(id)) {
      inbound.delete(id);
      return yield* Effect.die("The desktop tab detached before the server connected.");
    }
    yield* Effect.addFinalizer(() =>
      Effect.gen(function* () {
        if (inbound.get(id) === queue) inbound.delete(id);
        yield* Queue.shutdown(queue);
        yield* command({ type: "release", ...key });
      }),
    );
    // The relay serves one Playwright connection; a second would see the first's sessions.
    let connected = false;
    yield* server
      .run((socket) =>
        Effect.gen(function* () {
          if (connected) return;
          connected = true;
          const writer = yield* socket.writer;
          const reader = yield* socket.reader;
          // A detach shuts the queue down. Ending here closes the socket, so Playwright's
          // pending commands fail instead of waiting forever for the tab to answer.
          const toPlaywright = Stream.fromQueue(queue).pipe(
            Stream.runForEach((message) => writer.write(message)),
            Effect.exit,
          );
          const decoder = new TextDecoder();
          const toDesktop = reader.pull.pipe(
            Effect.flatMap((frames) =>
              Effect.forEach(
                frames,
                (frame) =>
                  command({
                    type: "cdp",
                    ...key,
                    message: typeof frame === "string" ? frame : decoder.decode(frame),
                  }),
                { discard: true },
              ),
            ),
            Effect.forever,
          );
          return yield* Effect.raceFirst(toPlaywright, toDesktop);
        }).pipe(Effect.scoped, Effect.ignore),
      )
      .pipe(Effect.forkScoped);
    const address = server.address;
    if (address._tag !== "InetAddressV4") return yield* Effect.die("Unexpected relay address.");
    return `ws://127.0.0.1:${address.port}/${secret}`;
  });

  const isShown = (key: DesktopTabKey) => shownTabs.get(keyOf(key)) ?? true;

  return DesktopBrowserChannel.of({
    get available() {
      return available();
    },
    awaitAttached: Effect.fn("DesktopBrowserChannel.awaitAttached")(function (key, timeout) {
      return Effect.scoped(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          if (attachedTabs.has(keyOf(key))) return true;
          return yield* Stream.fromSubscription(subscription).pipe(
            Stream.filter((change) => change.attached && keyOf(change.key) === keyOf(key)),
            Stream.runHead,
            Effect.map(Option.isSome),
            Effect.timeoutOption(timeout),
            Effect.map((result) => Option.getOrElse(result, () => false)),
          );
        }),
      );
    }),
    detached: Stream.fromPubSub(changes).pipe(
      Stream.filter((change) => !change.attached),
      Stream.map((change) => change.key),
    ),
    attached: Stream.fromPubSub(changes).pipe(
      Stream.filter((change) => change.attached),
      Stream.map((change) => change.key),
    ),
    isAttached: Effect.fn("DesktopBrowserChannel.isAttached")(function (key) {
      return Effect.sync(() => attachedTabs.has(keyOf(key)));
    }),
    isShown,
    awaitShown: Effect.fn("DesktopBrowserChannel.awaitShown")(function (key, timeout) {
      return Effect.scoped(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(shownReports);
          if (isShown(key)) return true;
          return yield* Stream.fromSubscription(subscription).pipe(
            Stream.filter((id) => id === keyOf(key)),
            Stream.runHead,
            Effect.map(Option.isSome),
            Effect.timeoutOption(timeout),
            Effect.map((result) => Option.getOrElse(result, () => false)),
          );
        }),
      );
    }),
    loadFailure: (key) => loadFailures.get(keyOf(key)),
    endpoint,
    turn: Effect.fn("DesktopBrowserChannel.turn")(function (threadId, active) {
      return command({ type: "turn", threadId, active });
    }),
    pointer: Effect.fn("DesktopBrowserChannel.pointer")(function (key, pointer) {
      return command({ type: "pointer", ...key, ...pointer });
    }),
    viewerSize: Effect.fn("DesktopBrowserChannel.viewerSize")(function (key, size) {
      return command({ type: "viewerSize", ...key, size });
    }),
  });
});

export const makeFromInput = Effect.fn("DesktopBrowserChannel.makeFromInput")(function* <E>(
  input: Stream.Stream<Uint8Array, Error>,
  writeLine: (line: string) => Effect.Effect<void, E>,
) {
  return yield* makeChannel(
    writeLine,
    () => true,
    (read) => read(input, Effect.void).pipe(Effect.forkScoped, Effect.asVoid),
  );
});

const make = Effect.gen(function* () {
  const config = yield* ServerConfig.ServerConfig;
  const inputFd = config.desktopBrowserFd;
  const controlFd = config.desktopBrowserControlFd;
  const inherited = inputFd !== undefined && controlFd !== undefined;
  const hostPlatform = yield* HostProcess.Platform;
  const environment = yield* HostProcess.Environment;
  const configuredSocket =
    !inherited && hostPlatform === "darwin" && config.host === "127.0.0.1"
      ? (environment[DESKTOP_BROWSER_SOCKET_ENV] ??
        (yield* Effect.promise(() => optedInDesktopBrowserSocket(config.stateDir))))
      : undefined;
  const address =
    !inherited &&
    hostPlatform === "darwin" &&
    config.host === "127.0.0.1" &&
    configuredSocket !== undefined &&
    NodePath.dirname(configuredSocket) === config.stateDir
      ? configuredSocket
      : undefined;
  let peer: NodeNet.Socket | undefined;
  if (!inherited && address === undefined) {
    return DesktopBrowserChannel.of({
      available: false,
      awaitAttached: Effect.fn("DesktopBrowserChannel.awaitAttached")(function () {
        return Effect.succeed(false);
      }),
      detached: Stream.empty,
      attached: Stream.empty,
      isAttached: Effect.fn("DesktopBrowserChannel.isAttached")(function () {
        return Effect.succeed(false);
      }),
      endpoint: Effect.fn("DesktopBrowserChannel.endpoint")(function () {
        return Effect.die("No desktop app is attached to this server.");
      }),
      turn: Effect.fn("DesktopBrowserChannel.turn")(function () {
        return Effect.void;
      }),
      pointer: Effect.fn("DesktopBrowserChannel.pointer")(function () {
        return Effect.void;
      }),
      viewerSize: Effect.fn("DesktopBrowserChannel.viewerSize")(function () {
        return Effect.void;
      }),
      isShown: () => false,
      awaitShown: Effect.fn("DesktopBrowserChannel.awaitShown")(function () {
        return Effect.succeed(false);
      }),
      loadFailure: () => undefined,
    });
  }

  return yield* makeChannel(
    (line): Effect.Effect<void, unknown> => {
      const bytes = Buffer.from(line);
      if (inherited) return writeAllToFileDescriptor(controlFd, bytes);
      const socket = peer;
      return socket
        ? Effect.tryPromise({
            try: () => writeDesktopBrowserSocket(socket, bytes),
            catch: (cause) => new DesktopBrowserSocketError({ cause }),
          })
        : Effect.void;
    },
    () => inherited || (peer !== undefined && !peer.destroyed),
    (read) =>
      Effect.gen(function* () {
        const readEvents = (readable: NodeNet.Socket) =>
          read(
            NodeStream.fromReadable<Uint8Array, Error>({
              evaluate: () => readable,
              closeOnDone: true,
              onError: (cause) => (cause instanceof Error ? cause : new Error(String(cause))),
            }),
            Effect.sync(() => {
              peer = undefined;
            }),
          );
        if (inherited) {
          // Filesystem pipe reads keep Node alive after scope shutdown.
          const readable = yield* Effect.acquireRelease(
            Effect.sync(() => new NodeNet.Socket({ fd: inputFd, readable: true, writable: false })),
            (stream) => Effect.sync(() => stream.destroy()),
          );
          yield* readEvents(readable).pipe(Effect.forkScoped);
        } else if (address !== undefined) {
          const sockets = yield* Queue.unbounded<NodeNet.Socket>();
          const listener = yield* Effect.acquireRelease(
            Effect.tryPromise({
              catch: (cause) => new DesktopBrowserSocketError({ cause }),
              try: async () => {
                const listen = () =>
                  listenOnDesktopBrowserSocket(address, (socket) => {
                    if (peer) {
                      socket.destroy();
                      return;
                    }
                    peer = socket;
                    Queue.offerUnsafe(sockets, socket);
                  });
                try {
                  return await listen();
                } catch (cause) {
                  if (!(cause instanceof Error && "code" in cause && cause.code === "EADDRINUSE"))
                    throw cause;
                  await removeStaleDesktopBrowserSocket(address);
                  return listen();
                }
              },
            }).pipe(
              Effect.tapError((cause) =>
                Effect.logWarning("Desktop browser socket unavailable", { cause }),
              ),
              Effect.option,
            ),
            (server) =>
              Effect.sync(() => {
                peer?.destroy();
                if (Option.isSome(server)) server.value.close();
              }),
          );
          if (Option.isSome(listener)) {
            yield* Stream.fromQueue(sockets).pipe(Stream.runForEach(readEvents), Effect.forkScoped);
          }
        }
      }),
  );
});

export const layer = Layer.effect(DesktopBrowserChannel, make);
