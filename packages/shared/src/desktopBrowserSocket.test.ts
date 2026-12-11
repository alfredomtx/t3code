// oxlint-disable effecttsgo/node-builtin-import -- Exercises real Unix sockets in a private test directory.
import * as NodeFSP from "node:fs/promises";
import * as NodeChildProcess from "node:child_process";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as HostProcess from "./HostProcess.ts";
import { expect, it } from "vite-plus/test";

import {
  connectDesktopBrowserSocket,
  listenOnDesktopBrowserSocket,
  optedInDesktopBrowserSocket,
  removeStaleDesktopBrowserSocket,
  writeDesktopBrowserSocket,
} from "./desktopBrowserSocket.ts";

it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "carries traffic both ways through a private socket",
  async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-b-"));
    const address = NodePath.join(directory, "s");
    const accepted = Promise.withResolvers<NodeNet.Socket>();
    const server = await listenOnDesktopBrowserSocket(address, accepted.resolve);
    try {
      const client = await connectDesktopBrowserSocket(address);
      const host = await accepted.promise;
      try {
        const incoming = new Promise<Buffer>((resolve) => host.once("data", resolve));
        await writeDesktopBrowserSocket(client, Buffer.from("event\n"));
        expect((await incoming).toString()).toBe("event\n");
        const outgoing = new Promise<Buffer>((resolve) => client.once("data", resolve));
        await writeDesktopBrowserSocket(host, Buffer.from("command\n"));
        expect((await outgoing).toString()).toBe("command\n");
        await expect(listenOnDesktopBrowserSocket(address, () => {})).rejects.toMatchObject({
          code: "EADDRINUSE",
        });
        await removeStaleDesktopBrowserSocket(address);
        expect((await NodeFSP.lstat(address)).isSocket()).toBe(true);
      } finally {
        client.destroy();
        host.destroy();
      }
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
  },
);

it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "opts in only from a private file and allows a paired desktop to select the backend socket",
  async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-b-"));
    const marker = NodePath.join(directory, "enable-native-agent-browser");
    try {
      expect(await optedInDesktopBrowserSocket(directory)).toBeUndefined();
      await NodeFSP.writeFile(marker, "", { mode: 0o600 });
      expect(await optedInDesktopBrowserSocket(directory)).toBe(
        NodePath.join(directory, "desktop-browser.sock"),
      );
      const backendAddress = NodePath.join(directory, "backend", "desktop-browser.sock");
      await NodeFSP.writeFile(marker, backendAddress + "\n");
      expect(await optedInDesktopBrowserSocket(directory)).toBe(backendAddress);
      await NodeFSP.chmod(marker, 0o644);
      expect(await optedInDesktopBrowserSocket(directory)).toBeUndefined();
    } finally {
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
  },
);

it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "removes a private socket left behind by an exited backend",
  async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-b-"));
    const address = NodePath.join(directory, "s");
    try {
      const child = NodeChildProcess.spawnSync(
        process.execPath,
        [
          "-e",
          'const [path] = process.argv.slice(1); process.umask(0o177); require("node:net").createServer().listen(path, () => process.exit(0));',
          address,
        ],
        { timeout: 5000 },
      );
      expect(child.status).toBe(0);
      expect((await NodeFSP.lstat(address)).isSocket()).toBe(true);
      await removeStaleDesktopBrowserSocket(address);
      await expect(NodeFSP.lstat(address)).rejects.toMatchObject({ code: "ENOENT" });
    } finally {
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
  },
);

it.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "rejects a shared directory and a non-socket endpoint",
  async () => {
    const directory = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "t3-b-"));
    const address = NodePath.join(directory, "s");
    try {
      await NodeFSP.chmod(directory, 0o755);
      await expect(listenOnDesktopBrowserSocket(address, () => {})).rejects.toThrow(
        "private directory",
      );
      await expect(connectDesktopBrowserSocket(address)).rejects.toThrow("private directory");
      await NodeFSP.chmod(directory, 0o700);
      await NodeFSP.writeFile(address, "", { mode: 0o600 });
      await expect(connectDesktopBrowserSocket(address)).rejects.toThrow("not a private socket");
    } finally {
      await NodeFSP.rm(directory, { recursive: true, force: true });
    }
  },
);
