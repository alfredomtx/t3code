import {
  EnvironmentId,
  ProjectId,
  ThreadId,
  SourceControlProviderKind,
  type PullRequestDetailView,
} from "@t3tools/contracts";
import { type ReactNode, useState } from "react";
import { pullRequestEnvironment } from "~/state/pullRequests";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { useRightPanelStore, selectActiveRightPanelSurface } from "~/rightPanelStore";
import { useOpenChangeRequestLink } from "~/lib/openPullRequestLink";
import { PullRequestDetailPanel } from "./PullRequestDetailPanel";

vi.mock("~/hooks/useLiveRefresh", () => ({ useLiveRefresh: () => {} }));
vi.mock(import("~/state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: () => vi.fn().mockResolvedValue(AsyncResult.success(undefined)),
}));
vi.mock("~/state/query", async (original) => ({
  ...(await original<typeof import("~/state/query")>()),
  useEnvironmentQuery: (atom: unknown) => {
    const isMain = atom === growthAtom(detail);
    const isRelease = atom === growthAtom(retargetedDetail);
    return {
      data: isMain ? { points: mainPoints } : isRelease ? { points: retargetedPoints } : null,
      dataUpdatedAt: 0,
      failure: null,
      isPending: false,
      isSuccess: isMain || isRelease,
      error: null,
      refresh: () => {
        if (isMain && onRefreshGrowth !== null) mainPoints = onRefreshGrowth;
      },
    };
  },
}));
vi.mock(import("~/state/usePullRequestStack"), async (original) => ({
  ...(await original()),
  usePullRequestStack: () => ({
    data: null,
    dataUpdatedAt: 0,
    failure: null,
    isPending: false,
    isSuccess: false,
    notice: null,
    isFresh: true,
    error: null,
    refresh: vi.fn(),
  }),
}));
vi.mock("@t3tools/client-runtime/change-request-links", async (original) => ({
  ...(await original<typeof import("@t3tools/client-runtime/change-request-links")>()),
  projectChangeRequestUrl: () => null,
  resolveChangeRequestLinkTarget: () => ({
    project: { id: "project", environmentId: EnvironmentId.make("environment") },
    repository: "owner/repo",
    number: 1,
  }),
}));
vi.mock("./usePullRequestDetail", async (original) => ({
  ...(await original<typeof import("./usePullRequestDetail")>()),
  pullRequestRefKey: () => "owner/repo/1",
  usePullRequestDetail: () => {
    const [shownDetail, setShownDetail] = useState(detail);
    return {
      canWriteSourceControl: false,
      detail: shownDetail,
      coreDetail: shownDetail,
      sharedSummary: shownDetail,
      activity: shownDetail,
      detailQuery: { isPending: false, refresh: () => setShownDetail(nextDetail) },
      activityQuery: { isPending: false, refresh: vi.fn() },
    };
  },
}));
vi.mock("./PullRequestSummaryTab", () => ({
  PullRequestSummaryTab: ({
    growth,
    onRefreshChecks,
  }: {
    growth?: ReactNode;
    onRefreshChecks: () => void;
  }) => (
    <div>
      <span>Summary content</span>
      <button type="button" onClick={onRefreshChecks}>
        Refresh PR
      </button>
      {growth}
    </div>
  ),
}));
vi.mock("./PullRequestTimelineTab", () => ({
  PullRequestTimelineTab: () => <div>Timeline content</div>,
}));
vi.mock("./PullRequestCodeTab", () => ({
  default: ({ selectedCommitOid }: { selectedCommitOid: string | null }) => (
    <div>{selectedCommitOid ?? "All commits"}</div>
  ),
}));

const initialOid = "a".repeat(40);
const growthOid = "b".repeat(40);
const headOid = "d".repeat(40);
const points = [
  { oid: initialOid, changedFiles: 20, additions: 60, deletions: 30 },
  { oid: growthOid, changedFiles: 40, additions: 70, deletions: 35 },
  { oid: headOid, changedFiles: 40, additions: 300, deletions: 150 },
];
const detail: PullRequestDetailView = {
  provider: SourceControlProviderKind.make("github"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  workspaceRoot: "/workspace",
  repository: "owner/repo",
  number: 1,
  title: "Test pull request",
  body: "Original description",
  url: "https://github.com/owner/repo/pull/1",
  author: { login: "author", name: null, avatarUrl: null },
  viewer: "author",
  state: "open",
  isDraft: false,
  mergeability: "mergeable",
  additions: 1,
  deletions: 0,
  changedFiles: 1,
  headBranch: "feature",
  baseBranch: "main",
  createdAt: "2026-09-01T00:00:00Z",
  updatedAt: "2026-09-01T00:00:00Z",
  mergedAt: null,
  closedAt: null,
  reviewers: [],
  labels: [],
  checks: [{ name: "Unit tests", status: "success", description: null, url: null }],
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewThreads: [],
  headSha: headOid,
  commits: points.map(({ oid }) => ({
    oid,
    messageHeadline: "Change",
    committedDate: "2026-09-01T00:00:00Z",
  })),
  mergeCapabilities: { merge: false, squash: false, rebase: false },
  capabilities: {
    diff: true,
    diffGrowth: true,
    comment: true,
    search: true,
    actions: [],
    mergeMethods: [],
    review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: true, comment: true },
  },
  viewerPermissions: {
    actions: [],
    comment: true,
    resolve: false,
    verdicts: [],
    requestReviewers: false,
  },
};

const ref = scopeThreadRef(EnvironmentId.make("environment"), ThreadId.make("thread"));
const commitOid = "c9c9bfe2e6fec8ee853695d92b2a8edabc5a367a";
const retargetedDetail: PullRequestDetailView = {
  ...detail,
  baseBranch: "release",
  commits: detail.commits.filter(({ oid }) => oid !== growthOid),
};
const retargetedPoints = [
  { oid: initialOid, changedFiles: 10, additions: 20, deletions: 5 },
  { oid: headOid, changedFiles: 24, additions: 40, deletions: 10 },
];
let nextDetail = detail;
let mainPoints = points;
let onRefreshGrowth: typeof points | null = null;

function growthAtom(view: PullRequestDetailView) {
  return pullRequestEnvironment.growth({
    environmentId: ref.environmentId,
    input: {
      projectId: view.projectId,
      repository: view.repository,
      number: view.number,
      baseBranch: view.baseBranch,
      commitOids: view.commits.map(({ oid }) => oid),
    },
  });
}

function fixtureForRefresh(update: { detail?: PullRequestDetailView; points?: typeof points }) {
  nextDetail = update.detail ?? detail;
  onRefreshGrowth = update.points ?? null;
  return {
    [Symbol.dispose]() {
      nextDetail = detail;
      mainPoints = points;
      onRefreshGrowth = null;
    },
  };
}

function Panel({ controlled = true }: { controlled?: boolean }) {
  const surface = useRightPanelStore((state) =>
    selectActiveRightPanelSurface(state.byThreadKey, ref),
  );
  const open = useOpenChangeRequestLink(ref);
  if (surface?.kind !== "pull-request") return null;
  const commitUrl = `${detail.url}/changes/${commitOid}`;
  return (
    <>
      <a href={commitUrl} onClick={(event) => open(event, commitUrl)}>
        Open commit link
      </a>
      <a href={detail.url} onClick={(event) => open(event, detail.url)}>
        Open PR link
      </a>
      <PullRequestDetailPanel
        environmentId={ref.environmentId}
        reference={detail}
        threadRef={ref}
        context="thread"
        shortcutsEnabled={false}
        getShortcutContext={() => ({
          terminalFocus: false,
          terminalOpen: false,
          previewFocus: false,
          previewOpen: false,
          isWeb: true,
          isDesktop: false,
        })}
        revealUrl={surface.revealUrl}
        onRevealSettled={(url) =>
          useRightPanelStore.getState().settlePullRequestReveal(ref, surface.id, url)
        }
        commitRequest={surface.commitRequest}
        onCommitRequestHandled={(id) =>
          useRightPanelStore.getState().consumePullRequestCommitRequest(ref, surface.id, id)
        }
        {...(controlled
          ? {
              selectedTab: surface.detailTab ?? "summary",
              onTabChange: (tab) =>
                useRightPanelStore.getState().setPullRequestDetailTab(ref, surface.id, tab),
            }
          : {})}
      />
    </>
  );
}

it.each(["Code", "Timeline"])(
  "returns the mounted %s panel to Summary when its plain PR link is clicked",
  async (label) => {
    useRightPanelStore.setState({ byThreadKey: {} });
    useRightPanelStore.getState().openPullRequest(ref, {
      projectId: detail.projectId,
      repository: detail.repository,
      number: detail.number,
    });
    await using screen = await render(<Panel />);
    await expect
      .element(screen.getByRole("button", { name: "Summary", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("button", { name: label, exact: true }));
    await expect
      .element(screen.getByRole("button", { name: label, exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await userEvent.click(screen.getByRole("link", { name: "Open PR link" }));
    await expect
      .element(screen.getByRole("button", { name: "Summary", exact: true }))
      .toHaveAttribute("aria-pressed", "true");
    await expect.element(screen.getByText("Summary content", { exact: true })).toBeVisible();
  },
);

it("keeps the linked commit selected when revealing a GitHub changes URL", async () => {
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().openPullRequest(ref, {
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
    detailTab: "code",
  });
  await using screen = await render(<Panel />);
  await expect.element(screen.getByText("All commits", { exact: true })).toBeVisible();
  await userEvent.click(screen.getByRole("link", { name: "Open commit link" }));
  await expect.element(screen.getByText(commitOid, { exact: true })).toBeVisible();
});

it("switches tabs without a controlling panel store", async () => {
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().openPullRequest(ref, {
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
  });
  await using screen = await render(<Panel controlled={false} />);
  const timeline = screen.getByRole("button", { name: "Timeline", exact: true });
  await userEvent.click(timeline);
  await expect.element(timeline).toHaveAttribute("aria-pressed", "true");
});

it("opens the exact commit from the changed-lines chart", async () => {
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().openPullRequest(ref, {
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
  });
  await using screen = await render(<Panel />);
  await expect.element(screen.getByText("Biggest jump +20 files")).toBeVisible();
  await expect.element(screen.getByText("Biggest jump +345 lines")).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "View ddddddd in Code" }));
  await expect
    .element(screen.getByRole("button", { name: "Code", exact: true }))
    .toHaveAttribute("aria-pressed", "true");
  await expect.element(screen.getByText(headOid, { exact: true })).toBeVisible();
});

it("replaces the growth jump when the PR changes base but keeps its head", async () => {
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().openPullRequest(ref, {
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
  });
  await using screen = await render(<Panel />);
  const files = screen.getByRole("region", { name: "Changed files after each commit" });
  const originalJump = files.getByRole("button", { name: "View bbbbbbb in Code" });
  await expect.element(originalJump).toBeVisible();
  using _fixture = fixtureForRefresh({ detail: retargetedDetail });
  await userEvent.click(screen.getByRole("button", { name: "Refresh PR" }));
  await expect.element(originalJump).not.toBeInTheDocument();
  await expect.element(screen.getByText("Biggest jump +14 files")).toBeVisible();
  await userEvent.click(files.getByRole("button", { name: "View ddddddd in Code" }));
  await expect.element(screen.getByText(headOid, { exact: true })).toBeVisible();
});

it("refreshes the chart when the comparison key has not changed", async () => {
  useRightPanelStore.setState({ byThreadKey: {} });
  useRightPanelStore.getState().openPullRequest(ref, {
    projectId: detail.projectId,
    repository: detail.repository,
    number: detail.number,
  });
  await using screen = await render(<Panel />);
  await expect.element(screen.getByText("Biggest jump +20 files")).toBeVisible();
  using _fixture = fixtureForRefresh({
    points: points.map((point) =>
      point.oid === initialOid ? { ...point, changedFiles: 24 } : point,
    ),
  });
  await userEvent.click(screen.getByRole("button", { name: "Refresh PR" }));
  await expect.element(screen.getByText("Biggest jump +16 files")).toBeVisible();
});
