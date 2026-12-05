import { act } from "../../test/render";
import { startDeferredChangeRequestLinkOpen } from "./openPullRequestLink";
import { useRouter } from "@tanstack/react-router";
import { EnvironmentId, ThreadId, type ScopedThreadRef } from "@t3tools/contracts";
import { scopeThreadRef, scopedThreadKey } from "@t3tools/client-runtime/environment";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";

import { render } from "../../test/render";

const state = vi.hoisted(() => ({
  preview: vi.fn(),
  openLink: vi.fn(),
  projects: undefined as ReadonlyArray<unknown> | undefined,
  threadShells: undefined as
    | Readonly<Record<string, { projectId: string; worktreePath: string | null }>>
    | undefined,
}));
vi.mock("../state/use-atom-query-runner", () => ({ useAtomQueryRunner: () => state.preview }));
vi.mock("../browser/useOpenLink", () => ({ useOpenLink: () => state.openLink }));
vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  usePrimaryEnvironmentId: () => EnvironmentId.make("local"),
}));
vi.mock("../state/entities", async (original) => ({
  ...(await original<typeof import("../state/entities")>()),
  readProjects: () => state.projects ?? [project],
  useProjects: () => [project],
  readProject: () => project,
  readThreadShell: (ref: ScopedThreadRef) =>
    state.threadShells?.[scopedThreadKey(ref)] ?? { projectId: "project", worktreePath: null },
}));
vi.mock("../state/server", async (original) => {
  const { Atom } = await import("effect/reactivity");
  return {
    ...(await original<typeof import("../state/server")>()),
    environmentServerConfigsAtom: Atom.make(new Map([["local", {}]])),
  };
});

import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import { __setClientSettingsForTests } from "../hooks/useSettings";
import { AppAtomRegistryProvider } from "../rpc/atomRegistry";
import {
  hostRightPanel,
  selectThreadRightPanelState,
  useRightPanelStore,
} from "../rightPanelStore";
import { useDiffPanelStore } from "../diffPanelStore";
import { useOpenChangeRequestLink } from "./openPullRequestLink";

const environmentId = EnvironmentId.make("local");
const threadRef = scopeThreadRef(environmentId, ThreadId.make("thread"));
const project = {
  id: "project",
  environmentId,
  workspaceRoot: "/repo",
  repositoryIdentity: {
    provider: "github",
    canonicalKey: "github.com/effect-ts/effect",
    displayName: "Effect-TS/effect",
    locator: {
      source: "git-remote",
      remoteName: "origin",
      remoteUrl: "https://github.com/Effect-TS/effect.git",
    },
  },
};
const commitUrl = `https://github.com/Effect-TS/effect/commit/${"a".repeat(40)}?plain=1#diff-original`;
const pullRequestCommitUrl = `https://github.com/Effect-TS/effect/pull/1/commits/${"a".repeat(40)}`;
const pullRequestUrl = "https://github.com/Effect-TS/effect/pull/86";

function CommitLink({
  url = commitUrl,
  targetRef = threadRef,
}: {
  url?: string;
  targetRef?: ScopedThreadRef;
}) {
  const open = useOpenChangeRequestLink(targetRef);
  return (
    <a href={url} onClick={(event) => open(event, url)}>
      Commit
    </a>
  );
}

function ThreadPullRequestLink() {
  const open = useOpenChangeRequestLink(threadRef);
  return (
    <a href={pullRequestUrl} onClick={(event) => open(event, pullRequestUrl)}>
      Pull request
    </a>
  );
}

function DeferredThreadLink({
  label,
  onStart,
}: {
  label: string;
  onStart: (isCurrent: () => boolean) => void;
}) {
  const router = useRouter();
  return (
    <button
      onClick={() => onStart(startDeferredChangeRequestLinkOpen(router, threadRef).isCurrent)}
    >
      {label}
    </button>
  );
}

function setup() {
  state.projects = undefined;
  state.threadShells = undefined;
  state.preview.mockReset().mockResolvedValue(AsyncResult.success({ sources: [] }));
  state.openLink.mockReset().mockResolvedValue(undefined);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    pullRequestLinksOpenInApp: true,
    browserLinkTarget: "system",
  });
  useDiffPanelStore.setState({
    byThreadKey: {},
    branchBaseRefByThreadKey: {},
  });
  useRightPanelStore.setState({ byThreadKey: {}, userActionRevisionByThreadKey: {} });
}

it("opens an available commit in the closed Diff pane without the pane resetting it", async () => {
  setup();
  const sha = "a".repeat(40);
  state.preview.mockResolvedValue(
    AsyncResult.success({ sources: [{ kind: "commit", headRef: sha }] }),
  );
  await using screen = await render(
    <AppAtomRegistryProvider>
      <CommitLink />
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("link", { name: "Commit" }).click();
  await vi.waitFor(() =>
    expect(useDiffPanelStore.getState().byThreadKey).toEqual({
      [scopedThreadKey(threadRef)]: { kind: "commit", sha, baseRef: null },
    }),
  );
});

it.each([
  ["", "code", { oid: "a".repeat(40) }],
  ["#discussion_r123", "timeline", { anchor: "#discussion_r123" }],
] as const)(
  "preserves the PR destination after an unavailable commit lookup (%s)",
  async (anchor, detailTab, request) => {
    setup();
    await using screen = await render(
      <AppAtomRegistryProvider>
        <CommitLink url={`${pullRequestCommitUrl}${anchor}`} />
      </AppAtomRegistryProvider>,
    );
    await screen.getByRole("link", { name: "Commit" }).click();
    await vi.waitFor(() => {
      const panel = selectThreadRightPanelState(
        useRightPanelStore.getState().byThreadKey,
        threadRef,
      );
      expect(panel.surfaces).toHaveLength(1);
      expect(panel.surfaces[0]).toMatchObject({
        detailTab,
        [detailTab === "code" ? "commitRequest" : "commentRequest"]: request,
      });
    });
    if (anchor === "") expect(state.preview).toHaveBeenCalledOnce();
    else expect(state.preview).not.toHaveBeenCalled();
    expect(state.openLink).not.toHaveBeenCalled();
  },
);

it("opens a thread's pull request beside it when its project is a folder with no remote", async () => {
  setup();
  state.projects = [{ ...project, repositoryIdentity: null }];
  await using screen = await render(
    <AppAtomRegistryProvider>
      <ThreadPullRequestLink />
    </AppAtomRegistryProvider>,
  );
  await screen.getByRole("link", { name: "Pull request" }).click();
  expect(useRightPanelStore.getState().byThreadKey[scopedThreadKey(threadRef)]).toMatchObject({
    isOpen: true,
    surfaces: [{ kind: "pull-request", projectId: "project", number: 86 }],
  });
  expect(state.openLink).not.toHaveBeenCalled();
});

it("does not reopen the parent panel when a side chat's commit lookup resolves after close", async () => {
  setup();
  const parentRef = scopeThreadRef(environmentId, ThreadId.make("parent"));
  const stopHosting = hostRightPanel(threadRef, parentRef);
  try {
    const commitLookup = Promise.withResolvers<unknown>();
    state.preview.mockReturnValue(commitLookup.promise);
    await using screen = await render(
      <AppAtomRegistryProvider>
        <CommitLink />
      </AppAtomRegistryProvider>,
    );
    await act(() => useRightPanelStore.getState().open(parentRef, "diff"));
    await screen.getByRole("link", { name: "Commit" }).click();
    expect(state.preview).toHaveBeenCalledOnce();
    await act(() => useRightPanelStore.getState().close(parentRef));
    await act(async () =>
      commitLookup.resolve(
        AsyncResult.success({ sources: [{ kind: "commit", headRef: "a".repeat(40) }] }),
      ),
    );
    expect(useDiffPanelStore.getState().byThreadKey).toEqual({});
  } finally {
    stopHosting();
  }
});

it("invalidates a deferred PR reference after leaving and returning", async () => {
  setup();
  let isCurrent = () => false;
  await using screen = await render(
    <AppAtomRegistryProvider>
      <DeferredThreadLink label="Slow PR reference" onStart={(check) => (isCurrent = check)} />
    </AppAtomRegistryProvider>,
    { router: "/local/thread" },
  );
  await screen.getByRole("button", { name: "Slow PR reference" }).click();
  expect(isCurrent()).toBe(true);
  await act(() => screen.router?.history.push("/local/another-thread"));
  await act(() => screen.router?.history.push("/local/thread"));
  expect(isCurrent()).toBe(false);
});
