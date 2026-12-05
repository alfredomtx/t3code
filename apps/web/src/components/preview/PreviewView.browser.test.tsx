import {
  BUILT_IN_BROWSER_PROFILES,
  DEFAULT_BROWSER_PROFILE_ID,
  DEFAULT_PREVIEW_APPEARANCE,
  DEFAULT_PREVIEW_ZOOM_FACTOR,
  EnvironmentId,
  FILL_PREVIEW_VIEWPORT,
  ThreadId,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { type ComponentProps } from "react";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../../test/render";

import type { PreviewableServer } from "./useDiscoveredLocalServers";

const mocks = vi.hoisted(() => ({
  refresh: vi.fn(async () => undefined),
  serverReload: vi.fn(),
  streamedServerTab: false,
  localHeadlessTab: false,
  openPreview: vi.fn(),
  closePreview: vi.fn(),
  navigate: vi.fn(async (_tabId: string, _url: string): Promise<void> => undefined),
  rememberPreviewUrl: vi.fn(),
  readPreparedConnection: vi.fn(() => ({ httpBaseUrl: "http://172.25.85.75:3773" })),
  readEnvironmentScope: vi.fn((_environmentId?: unknown, _scope?: unknown) => true),
  setAnnotationSendEnabled: vi.fn(async (_tabId: string, _enabled: boolean): Promise<void> => {}),
  cancelPickElement: vi.fn(async (_tabId: string) => undefined),
  openPictureInPicture: vi.fn(async (_tabId: string): Promise<void> => undefined),
  closePictureInPicture: vi.fn(async (_tabId: string): Promise<void> => undefined),
  pickElement: vi.fn(),
  addPreviewAnnotation: vi.fn(),
  addImage: vi.fn(),
  pictureInPicture: false,
  showEmptyState: false,
  idleServerTab: false,
  idleDesktopTab: false,
  idleDesktopOverlay: false,
  loading: false,
  nativeServerTab: false,
  serverEpoch: null as string | null,
  servers: [] as PreviewableServer[],
  recordingTabIds: new Set<string>(),
  recordingRuntimeTabId: null as string | null,
  recordVisitForThread: vi.fn(),
  captureScreenshot: vi.fn(),
  stopBrowserRecording: vi.fn(),
  readArtifact: vi.fn(async (_path: string) => new Uint8Array([1, 2, 3])),
}));

const STUB_BROWSER_DEFAULTS = {
  viewport: FILL_PREVIEW_VIEWPORT,
  zoomFactor: DEFAULT_PREVIEW_ZOOM_FACTOR,
  appearance: DEFAULT_PREVIEW_APPEARANCE,
  autoShowFloatingPreview: true,
  profiles: BUILT_IN_BROWSER_PROFILES,
  profileId: DEFAULT_BROWSER_PROFILE_ID,
};

// The desktop bridge only exists inside Electron; the view reads it once at import.
vi.mock(import("./previewBridge"), async (original) => ({
  ...(await original()),
  previewBridge: {
    navigate: mocks.navigate,
    pickElement: mocks.pickElement,
    captureScreenshot: mocks.captureScreenshot,
    readArtifact: mocks.readArtifact,
    revealArtifact: vi.fn(async () => undefined),
    annotationVoice: { onEvent: () => () => {}, update: async () => {} },
    setAnnotationSendEnabled: mocks.setAnnotationSendEnabled,
    cancelPickElement: mocks.cancelPickElement,
    refresh: mocks.refresh,
    goBack: vi.fn(async () => undefined),
    goForward: vi.fn(async () => undefined),
    hardReload: vi.fn(async () => undefined),
    openDevTools: vi.fn(async () => undefined),
    setColorScheme: vi.fn(async () => undefined),
    zoomIn: vi.fn(async () => undefined),
    zoomOut: vi.fn(async () => undefined),
    resetZoom: vi.fn(async () => undefined),
    clearCookies: vi.fn(async () => undefined),
    clearCache: vi.fn(async () => undefined),
    pictureInPicture: {
      open: mocks.openPictureInPicture,
      close: mocks.closePictureInPicture,
    },
    findInPage: vi.fn(async () => undefined),
    stopFindInPage: vi.fn(async () => undefined),
    onFindResult: vi.fn(() => () => undefined),
  } as never,
}));
vi.mock(import("~/browserHistoryStore"), async (original) => ({
  ...(await original()),
  recordVisitForThread: mocks.recordVisitForThread,
}));
vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readPreparedConnection: mocks.readPreparedConnection as never,
  readEnvironmentScope: mocks.readEnvironmentScope,
  useEnvironmentScope: mocks.readEnvironmentScope,
}));
vi.mock(import("~/browser/browserDefaults"), async (original) => ({
  ...(await original()),
  useBrowserDefaults: () => STUB_BROWSER_DEFAULTS,
  getBrowserDefaults: () => STUB_BROWSER_DEFAULTS,
  resolveBrowserDefaults: () => Promise.resolve(STUB_BROWSER_DEFAULTS),
}));
vi.mock(import("~/previewStateStore"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    isPreviewSupportedInRuntime: () =>
      mocks.localHeadlessTab || actual.isPreviewSupportedInRuntime(),
    rememberPreviewUrl: mocks.rememberPreviewUrl,
    useThreadPreviewState: ((ref: ScopedThreadRef) => ({
      ...actual.useThreadPreviewState(ref),
      activeTabId: "tab-1",
      serverEpoch: mocks.serverEpoch,
      desktopByTabId: {
        "tab-1": {
          hasWebContents: true,
          navStatus: mocks.idleDesktopOverlay
            ? { _tag: "Idle" }
            : { _tag: "Success", url: "http://example.com/", title: "Example" },
          canGoBack: false,
          canGoForward: false,
          loading: mocks.loading,
          zoomFactor: 1,
          pictureInPicture: mocks.pictureInPicture,
          colorScheme: "system",
          audioMuted: false,
          audible: false,
          controller: "none",
        },
      },
      recentlySeenUrls: [],
      sessions: mocks.showEmptyState
        ? {}
        : mocks.idleServerTab || mocks.idleDesktopTab
          ? {
              "tab-1": {
                threadId: "thread-1",
                tabId: "tab-1",
                runtime: mocks.idleDesktopTab ? "desktop" : "server",
                navStatus: { _tag: "Idle" },
                canGoBack: false,
                canGoForward: false,
                updatedAt: "2026-07-13T00:00:00.000Z",
              },
            }
          : {
              "tab-1": {
                threadId: "thread-1",
                tabId: "tab-1",
                runtime: mocks.nativeServerTab || mocks.streamedServerTab ? "server" : "desktop",
                ...(mocks.localHeadlessTab ? { headless: true } : {}),
                navStatus: { _tag: "Success", url: "http://example.com/", title: "Example" },
                canGoBack: false,
                canGoForward: false,
                updatedAt: "2026-07-13T00:00:00.000Z",
              },
            },
    })) as never,
  };
});
vi.mock(import("~/state/environments"), async (original) => ({
  ...(await original()),
  useEnvironment: (() => ({ label: "WSL" })) as never,
  useEnvironmentHttpBaseUrl: () => "http://172.25.85.75:3773",
  usePrimaryEnvironmentId: () =>
    mocks.localHeadlessTab ? EnvironmentId.make("environment-1") : null,
}));
vi.mock(import("~/state/entities"), async (original) => ({
  ...(await original()),
  useEnvironmentSupportsServerBrowser: () => mocks.localHeadlessTab,
}));
vi.mock(import("~/state/use-atom-command"), async (original) => {
  const actual = await original();
  const { previewEnvironment } = await import("~/state/preview");
  return {
    ...actual,
    useAtomCommand: ((command, label) => {
      if (Object.is(command, previewEnvironment.open)) return mocks.openPreview;
      if (Object.is(command, previewEnvironment.close)) return mocks.closePreview;
      return actual.useAtomCommand(command, label);
    }) as typeof actual.useAtomCommand,
  };
});
vi.mock(import("~/browser/browserRecording"), async (original) => ({
  ...(await original()),
  findActiveBrowserRecordingRuntimeTabId: () => mocks.recordingRuntimeTabId,
  useActiveBrowserRecordingTabIds: () => mocks.recordingTabIds,
  stopBrowserRecording: mocks.stopBrowserRecording,
}));
vi.mock(import("./useDiscoveredLocalServers"), async (original) => ({
  ...(await original()),
  useDiscoveredLocalServers: () => mocks.servers,
}));
vi.mock(import("./usePreviewSession"), async (original) => ({
  ...(await original()),
  usePreviewSession: () => {},
}));

// Capture toasts belong to the capture's thread and only render while it is open.
vi.mock(import("~/hooks/useThreadRouteTarget"), async (original) => ({
  ...(await original()),
  useThreadRouteTarget: () => ({
    kind: "server" as const,
    threadRef: { environmentId: "environment-1", threadId: "thread-1" } as never,
  }),
}));

vi.mock(import("~/browser/previewRuntime"), async (original) => ({
  ...(await original()),
  useRendersServerTabNatively: () => mocks.nativeServerTab,
}));

vi.mock(import("~/browser/ServerBrowserSurface"), async (original) => {
  const actual = await original();
  const { useImperativeHandle } = await import("react");
  return {
    ...actual,
    ServerBrowserSurface: ({
      ref,
      onControl,
      className,
    }: ComponentProps<typeof actual.ServerBrowserSurface>) => {
      useImperativeHandle(ref, () => ({
        navigate: () => {},
        history: () => {},
        viewport: () => {},
        canvas: () => null,
        reload: mocks.serverReload,
        stopLoading: () => {},
      }));
      return (
        <div data-testid="server-browser-surface" className={className}>
          <button
            className="fixed top-0 left-0 z-50"
            onClick={() =>
              onControl?.({ controller: "you", canOperate: true, generation: 1, dialog: null })
            }
          >
            Grant browser control
          </button>
        </div>
      );
    },
  };
});

vi.mock(import("~/browser/browserViewportActions"), { spy: true });

import { useComposerDraftStore } from "~/composerDraftStore";
import { useBrowserPointerStore } from "~/browser/browserPointerStore";
import { previewRuntimeTabId } from "~/browser/previewRuntimeTabId";
import { usePreviewMiniPlayerStore } from "~/previewMiniPlayerStore";
import { PreviewView } from "./PreviewView";
import { AppAtomRegistryProvider } from "~/rpc/atomRegistry";

function PreviewViewWithRegistry(props: ComponentProps<typeof PreviewView>) {
  return (
    <AppAtomRegistryProvider>
      <PreviewView {...props} />
    </AppAtomRegistryProvider>
  );
}
import {
  applyPreviewServerSnapshot,
  requestPreviewReload,
  resetPreviewStateForTests,
} from "~/previewStateStore";
import { ToastProvider } from "~/components/ui/toast";
import { ComposerHandleContext } from "~/composerHandleContext";
import type { ChatComposerHandle } from "../chat/ChatComposer";

const TEST_THREAD_REF = {
  environmentId: EnvironmentId.make("environment-1"),
  threadId: ThreadId.make("thread-1"),
} as const;
const TEST_RUNTIME_TAB_ID = previewRuntimeTabId(TEST_THREAD_REF, null, "tab-1");

function view(onSendAnnotation?: ComponentProps<typeof PreviewView>["onSendAnnotation"]) {
  return (
    <PreviewViewWithRegistry
      threadRef={TEST_THREAD_REF}
      tabId="tab-1"
      visible
      {...(onSendAnnotation ? { onSendAnnotation } : {})}
    />
  );
}

// The mocked modules and stores are shared by the whole file, so every test starts by
// resetting them.
function setup() {
  vi.clearAllMocks();
  resetPreviewStateForTests();
  mocks.streamedServerTab = false;
  mocks.localHeadlessTab = false;
  mocks.openPreview.mockReset();
  mocks.closePreview.mockReset();
  mocks.readEnvironmentScope.mockReset().mockReturnValue(true);
  mocks.setAnnotationSendEnabled.mockReset().mockResolvedValue(undefined);
  mocks.pickElement.mockReset();
  mocks.pictureInPicture = false;
  mocks.showEmptyState = false;
  mocks.idleServerTab = false;
  mocks.idleDesktopTab = false;
  mocks.idleDesktopOverlay = false;
  mocks.loading = false;
  mocks.nativeServerTab = false;
  mocks.serverEpoch = null;
  mocks.servers = [];
  mocks.recordingTabIds = new Set();
  mocks.recordingRuntimeTabId = null;
  useComposerDraftStore.setState({
    addPreviewAnnotation: mocks.addPreviewAnnotation,
    addImage: mocks.addImage,
  });
  usePreviewMiniPlayerStore.setState({ byThreadKey: {} });
  useBrowserPointerStore.setState({ byTabId: {} });
}

describe("PreviewView", () => {
  it("moves a local headless tab to the T3 desktop browser", async () => {
    setup();
    mocks.streamedServerTab = true;
    mocks.localHeadlessTab = true;
    mocks.openPreview.mockResolvedValue(
      AsyncResult.success({
        threadId: TEST_THREAD_REF.threadId,
        tabId: "tab-desktop",
        navStatus: { _tag: "Loading", url: "http://example.com/", title: "" },
        canGoBack: false,
        canGoForward: false,
        updatedAt: "2026-07-13T00:00:00.000Z",
      }),
    );
    mocks.closePreview.mockResolvedValue(AsyncResult.success(undefined));
    await using screen = await render(view());
    await screen.getByRole("button", { name: "Preview menu" }).click();
    await page.getByRole("menuitem", { name: "Open in T3 desktop browser" }).click();

    expect(mocks.openPreview).toHaveBeenCalledExactlyOnceWith({
      environmentId: TEST_THREAD_REF.environmentId,
      input: {
        threadId: TEST_THREAD_REF.threadId,
        url: "http://example.com/",
        profileId: DEFAULT_BROWSER_PROFILE_ID,
        viewport: FILL_PREVIEW_VIEWPORT,
      },
    });
    expect(mocks.closePreview).toHaveBeenCalledExactlyOnceWith({
      environmentId: TEST_THREAD_REF.environmentId,
      input: { threadId: TEST_THREAD_REF.threadId, tabId: "tab-1" },
    });
  });

  const savedCapture = (kind: "screenshot" | "recording", sizeBytes = 3) => {
    const artifact =
      kind === "screenshot"
        ? { id: "shot", path: "/artifacts/shot.png", mimeType: "image/png", sizeBytes }
        : { id: "clip", path: "/artifacts/clip.webm", mimeType: "video/webm", sizeBytes };
    if (kind === "recording") {
      mocks.recordingRuntimeTabId = TEST_RUNTIME_TAB_ID;
      mocks.stopBrowserRecording.mockResolvedValue(artifact);
    } else {
      mocks.captureScreenshot.mockResolvedValue(artifact);
    }
    return artifact;
  };

  const renderWithComposer = (handle: Partial<ChatComposerHandle>) =>
    render(
      <ComposerHandleContext value={{ current: handle as ChatComposerHandle }}>
        <ToastProvider timeout={0}>{view()}</ToastProvider>
      </ComposerHandleContext>,
    );

  it.each([
    { kind: "screenshot", capture: "Capture screenshot", saved: "Screenshot saved" },
  ] as const)("stages a saved $kind in its chat from Attach to chat", async (capture) => {
    setup();
    const artifact = savedCapture(capture.kind);
    const attachFilesToThread = vi.fn(async (_threadRef: unknown, _files: File[]) => true);
    const attachmentLimitFor = vi.fn(() => ({ maxBytes: 1024 }));
    await using _screen = await renderWithComposer({ attachFilesToThread, attachmentLimitFor });
    await userEvent.click(page.getByRole("button", { name: capture.capture }));
    await expect.element(page.getByText(capture.saved)).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Copy path" })).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Copy image" })).not.toBeInTheDocument();
    await userEvent.click(page.getByRole("button", { name: "Attach to chat" }));

    await vi.waitFor(() => expect(attachFilesToThread).toHaveBeenCalledOnce());
    expect(attachmentLimitFor).toHaveBeenCalledWith(TEST_THREAD_REF, {
      name: artifact.path.slice(11),
      type: artifact.mimeType,
    });
    expect(mocks.readArtifact).toHaveBeenCalledWith(artifact.id, 1024);
    const [threadRef, [file]] = attachFilesToThread.mock.calls[0]!;
    expect(threadRef).toBe(TEST_THREAD_REF);
    expect(file).toMatchObject({ name: artifact.path.slice(11), type: artifact.mimeType, size: 3 });

    attachmentLimitFor.mockReturnValue(null as never);
    await userEvent.click(page.getByRole("button", { name: "Attach to chat" }));
    await expect
      .element(page.getByText("Open the chat this capture came from and try again."))
      .toBeVisible();
    expect(mocks.readArtifact).toHaveBeenCalledOnce();
  });
});

it.each([false, true])(
  "reloads only the visible reused native tab once (server-native %s)",
  async (serverNative) => {
    setup();
    mocks.nativeServerTab = serverNative;
    applyPreviewServerSnapshot(TEST_THREAD_REF, {
      threadId: TEST_THREAD_REF.threadId,
      tabId: "tab-1",
      navStatus: { _tag: "Success", url: "http://example.com/", title: "Example" },
      canGoBack: false,
      canGoForward: false,
      updatedAt: "2026-07-13T00:00:00.000Z",
    });
    requestPreviewReload(TEST_THREAD_REF, "tab-1");
    await using screen = await render(
      <PreviewViewWithRegistry threadRef={TEST_THREAD_REF} tabId="tab-1" visible={false} />,
    );
    expect(mocks.refresh).not.toHaveBeenCalled();
    await screen.rerender(
      <PreviewViewWithRegistry threadRef={TEST_THREAD_REF} tabId="tab-1" visible />,
    );
    expect(mocks.refresh).toHaveBeenCalledExactlyOnceWith(TEST_RUNTIME_TAB_ID);
    await screen.rerender(
      <PreviewViewWithRegistry threadRef={TEST_THREAD_REF} tabId="tab-1" visible={false} />,
    );
    await screen.rerender(
      <PreviewViewWithRegistry threadRef={TEST_THREAD_REF} tabId="tab-1" visible />,
    );
    expect(mocks.refresh).toHaveBeenCalledOnce();
  },
);

it("waits for streamed browser control before reloading a reused link", async () => {
  setup();
  mocks.streamedServerTab = true;
  applyPreviewServerSnapshot(TEST_THREAD_REF, {
    threadId: TEST_THREAD_REF.threadId,
    tabId: "tab-1",
    runtime: "server",
    navStatus: { _tag: "Success", url: "http://example.com/", title: "Example" },
    canGoBack: false,
    canGoForward: false,
    updatedAt: "2026-07-13T00:00:00.000Z",
  });
  requestPreviewReload(TEST_THREAD_REF, "tab-1");
  await using screen = await render(view());
  expect(mocks.serverReload).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Grant browser control" }).click();
  expect(mocks.serverReload).toHaveBeenCalledOnce();
  expect(mocks.refresh).not.toHaveBeenCalled();
});
