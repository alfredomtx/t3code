// oxlint-disable effecttsgo/node-builtin-import -- Socket validation checks POSIX file type, ownership, and mode.
import * as NodeFSP from "node:fs/promises";
import * as NodeNet from "node:net";
import * as NodePath from "node:path";
import * as Schema from "effect/Schema";

export class DesktopBrowserSocketError extends Schema.TaggedError<DesktopBrowserSocketError>()(
  "DesktopBrowserSocketError",
  { cause: Schema.Defect() },
) {}

export const DESKTOP_BROWSER_SOCKET_ENV = "T3CODE_DESKTOP_BROWSER_SOCKET";

export async function optedInDesktopBrowserSocket(stateDir: string): Promise<string | undefined> {
  const localAddress = NodePath.join(stateDir, "desktop-browser.sock");
  const markerPath = NodePath.join(stateDir, "enable-native-agent-browser");
  try {
    await checkDesktopBrowserSocketDirectory(localAddress);
    const marker = await NodeFSP.lstat(markerPath);
    if (!marker.isFile() || marker.uid !== process.getuid?.() || (marker.mode & 0o077) !== 0) {
      return undefined;
    }
    if (marker.size > 1024) return undefined;
    const address = (await NodeFSP.readFile(markerPath, "utf8")).trim() || localAddress;
    return NodePath.isAbsolute(address) ? address : undefined;
  } catch {
    return undefined;
  }
}

export async function checkDesktopBrowserSocketDirectory(address: string): Promise<void> {
  const uid = process.getuid?.();
  if (!NodePath.isAbsolute(address) || uid === undefined) {
    throw new Error("The desktop browser socket must use an absolute Unix path.");
  }
  const directory = await NodeFSP.lstat(NodePath.dirname(address));
  if (!directory.isDirectory() || directory.uid !== uid || (directory.mode & 0o077) !== 0) {
    throw new Error("The desktop browser socket requires a private directory owned by this user.");
  }
}

async function statDesktopBrowserSocket(address: string) {
  const endpoint = await NodeFSP.lstat(address);
  if (
    !endpoint.isSocket() ||
    endpoint.uid !== process.getuid?.() ||
    (endpoint.mode & 0o077) !== 0
  ) {
    throw new Error("The desktop browser endpoint is not a private socket owned by this user.");
  }
  return endpoint;
}

export async function connectDesktopBrowserSocket(address: string): Promise<NodeNet.Socket> {
  await checkDesktopBrowserSocketDirectory(address);
  await statDesktopBrowserSocket(address);
  const socket = NodeNet.createConnection(address);
  socket.on("error", () => socket.destroy());
  await new Promise<void>((resolve, reject) => {
    socket.once("connect", resolve);
    socket.once("error", reject);
  });
  return socket;
}

export async function listenOnDesktopBrowserSocket(
  address: string,
  accept: (socket: NodeNet.Socket) => void,
): Promise<NodeNet.Server> {
  await checkDesktopBrowserSocketDirectory(address);
  const server = NodeNet.createServer((socket) => {
    socket.on("error", () => socket.destroy());
    accept(socket);
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(address, () => {
      server.removeListener("error", reject);
      resolve();
    });
  });
  try {
    await NodeFSP.chmod(address, 0o600);
    return server;
  } catch (cause) {
    server.close();
    throw cause;
  }
}

// The backend holds the state directory's ownership lock before it starts the relay.
export async function removeStaleDesktopBrowserSocket(address: string): Promise<void> {
  await checkDesktopBrowserSocketDirectory(address);
  const prior = await statDesktopBrowserSocket(address);
  try {
    const active = await connectDesktopBrowserSocket(address);
    active.destroy();
    return;
  } catch (cause) {
    if (!(cause instanceof Error && "code" in cause && cause.code === "ECONNREFUSED")) throw cause;
  }
  const current = await statDesktopBrowserSocket(address);
  if (current.dev === prior.dev && current.ino === prior.ino) await NodeFSP.unlink(address);
}

export function writeDesktopBrowserSocket(socket: NodeNet.Socket, data: Uint8Array) {
  return new Promise<void>((resolve, reject) => {
    socket.write(data, (error) => (error ? reject(error) : resolve()));
  });
}
