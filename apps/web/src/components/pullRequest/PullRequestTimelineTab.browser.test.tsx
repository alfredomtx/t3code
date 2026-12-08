import {
  EnvironmentId,
  ProjectId,
  SourceControlProviderKind,
  type PullRequestDetailView,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";

const linkState = vi.hoisted(() => ({
  openLink: vi.fn(async () => {}),
  useOpenLink: vi.fn(),
}));
vi.mock(import("~/browser/useOpenLink"), () => ({
  useOpenLink: (threadRef: unknown) => {
    linkState.useOpenLink(threadRef);
    return linkState.openLink;
  },
}));

import { render } from "../../../test/render";
import { PullRequestTimelineTab } from "./PullRequestTimelineTab";

vi.mock(import("~/state/use-atom-command"), () => ({ useAtomCommand: () => vi.fn() }));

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
  commits: [],
  mergeCapabilities: { merge: false, squash: false, rebase: false },
  capabilities: {
    diff: true,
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

const original = {
  id: "root",
  author: detail.author,
  body: "Root review finding",
  createdAt: detail.createdAt,
  url: `${detail.url}#discussion_r123`,
};
const reply = {
  ...original,
  id: "reply",
  body: "The linked reply",
  url: `${detail.url}#discussion_r456`,
};
const reviewed: PullRequestDetailView = {
  ...detail,
  reviewThreads: [
    {
      id: "thread",
      path: "src/example.ts",
      line: 60,
      side: "right",
      isResolved: true,
      isOutdated: true,
      comments: [original, reply],
    },
  ],
};
const tab = (
  id: string | undefined,
  onHandled: (id: string) => void,
  value = reviewed,
  anchor = "#discussion_r456",
) => (
  <div style={{ height: 220 }}>
    <PullRequestTimelineTab
      scrollerRef={() => {}}
      detail={value}
      environmentId={EnvironmentId.make("environment")}
      reference={value}
      order="newest"
      onOpenCommit={() => {}}
      onRefresh={() => {}}
      commentRequest={id === undefined ? undefined : { id, anchor }}
      onCommentRequestHandled={onHandled}
    />
  </div>
);

it("reveals and focuses a reply inside a resolved review thread and repeats navigation", async () => {
  const handled = vi.fn();
  await using screen = await render(tab("first", handled));
  await expect.element(screen.getByText("The linked reply")).toBeVisible();
  await vi.waitFor(() => expect(document.activeElement?.textContent).toContain("The linked reply"));
  await vi.waitFor(() => expect(handled).toHaveBeenCalledWith("first"));
  const target = screen.getByText("The linked reply").element().closest("article")!;
  target.blur();
  await screen.rerender(tab("second", handled));
  await vi.waitFor(() => expect(document.activeElement).toBe(target));
  await vi.waitFor(() => expect(handled).toHaveBeenCalledWith("second"));
});

it("opens a collapsed ordinary comment group for an issue comment link", async () => {
  const value: PullRequestDetailView = {
    ...detail,
    comments: [
      {
        ...original,
        kind: "issue-comment",
        path: null,
        reviewState: null,
        body: "Linked conversation comment",
        url: `${detail.url}#issuecomment-789`,
      },
    ],
  };
  const handled = vi.fn();
  await using screen = await render(tab("issue", handled, value, "#issuecomment-789"));
  await expect.element(screen.getByText("Linked conversation comment")).toBeVisible();
  await vi.waitFor(() =>
    expect(document.activeElement?.textContent).toContain("Linked conversation comment"),
  );
  await vi.waitFor(() => expect(handled).toHaveBeenCalledWith("issue"));
});

it("scrolls a late comment request inside a long collapsed conversation into the viewport", async () => {
  const value: PullRequestDetailView = {
    ...detail,
    comments: [
      ...Array.from({ length: 20 }, (_, index) => ({
        ...original,
        id: `other-${index}`,
        kind: "issue-comment" as const,
        path: null,
        reviewState: null,
        body: `Other conversation comment ${index}`,
        createdAt: "2026-09-02T00:00:00Z",
        url: `${detail.url}#issuecomment-${1000 + index}`,
      })),
      {
        ...original,
        kind: "issue-comment",
        path: null,
        reviewState: null,
        body: "Deep linked comment",
        url: `${detail.url}#issuecomment-789`,
      },
    ],
  };
  const handled = vi.fn();
  await using screen = await render(tab(undefined, handled, value, "#issuecomment-789"));
  await screen.rerender(tab("late", handled, value, "#issuecomment-789"));
  await vi.waitFor(() => {
    const target = screen.getByText("Deep linked comment").element().closest("article")!;
    const scroller = screen.container.querySelector(".scrollbar-gutter-both")!;
    const bounds = target.getBoundingClientRect();
    const viewport = scroller.getBoundingClientRect();
    expect(document.activeElement).toBe(target);
    expect(bounds.top).toBeGreaterThanOrEqual(viewport.top);
    expect(bounds.bottom).toBeLessThanOrEqual(viewport.bottom);
  });
  expect(handled).toHaveBeenCalledWith("late");
});

import "../../index.css";
const COMMITS = 2000;

const hugeDetail: PullRequestDetailView = {
  provider: SourceControlProviderKind.make("github"),
  projectId: ProjectId.make("project"),
  projectTitle: "Project",
  workspaceRoot: "/workspace",
  repository: "owner/repo",
  number: 1,
  title: "Huge pull request",
  body: "",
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
  checks: [],
  comments: [],
  commentCount: 0,
  commentsTruncated: false,
  reviewThreads: [],
  commits: Array.from({ length: COMMITS }, (_, index) => ({
    oid: `${index.toString(16).padStart(7, "0")}${"0".repeat(33)}`,
    messageHeadline: `Commit number ${index}`,
    committedDate: new Date(Date.UTC(2026, 8, 1, 0, index)).toISOString(),
  })),
  mergeCapabilities: { merge: false, squash: false, rebase: false },
  capabilities: {
    diff: true,
    comment: true,
    search: true,
    actions: [],
    mergeMethods: [],
    review: { inlineComment: false, reply: false, resolve: false, verdicts: [] },
    reviewers: { request: false, listCandidates: false },
    edit: { changeRequest: false, comment: false },
  },
  viewerPermissions: {
    actions: [],
    comment: false,
    resolve: false,
    verdicts: [],
    requestReviewers: false,
  },
};

it("mounts only the timeline rows near the viewport of a huge pull request", async () => {
  await using screen = await render(
    <div style={{ height: 600 }}>
      <PullRequestTimelineTab
        scrollerRef={() => {}}
        detail={hugeDetail}
        environmentId={EnvironmentId.make("environment")}
        reference={hugeDetail}
        order="oldest"
        onOpenCommit={() => {}}
        onRefresh={() => {}}
      />
    </div>,
  );
  await expect.element(screen.getByText("Commit number 0")).toBeVisible();
  const mounted = screen.container.querySelectorAll("button").length;
  expect(mounted).toBeGreaterThan(0);
  expect(mounted).toBeLessThan(COMMITS / 10);
});

it.each(["review", "issue-comment", "resolved-reply"] as const)(
  "reveals a linked %s below the virtual viewport",
  async (kind) => {
    const url = `${detail.url}#${kind === "review" ? "pullrequestreview-123" : kind === "issue-comment" ? "issuecomment-123" : "discussion_r123"}`;
    const linkedDetail: PullRequestDetailView = {
      ...hugeDetail,
      comments:
        kind === "resolved-reply"
          ? []
          : [
              {
                id: "linked",
                kind,
                author: detail.author,
                body: "Linked reply",
                createdAt: "2026-10-01T00:00:00Z",
                url,
                path: null,
                reviewState: kind === "review" ? "CHANGES_REQUESTED" : null,
              },
            ],
      reviewThreads:
        kind !== "resolved-reply"
          ? []
          : [
              {
                id: "thread",
                path: "src/test.ts",
                line: 5,
                side: "right",
                isResolved: true,
                isOutdated: false,
                comments: [
                  {
                    id: "root",
                    author: detail.author,
                    body: "Root comment",
                    createdAt: "2026-10-01T00:00:00Z",
                    url: `${detail.url}#discussion_r122`,
                  },
                  {
                    id: "reply",
                    author: detail.author,
                    body: "Linked reply",
                    createdAt: "2026-10-01T00:01:00Z",
                    url,
                  },
                ],
              },
            ],
    };
    const settled = vi.fn();
    await using screen = await render(
      <div style={{ height: 600 }}>
        <PullRequestTimelineTab
          scrollerRef={() => {}}
          detail={linkedDetail}
          environmentId={EnvironmentId.make("environment")}
          reference={hugeDetail}
          order="oldest"
          onOpenCommit={() => {}}
          onRefresh={() => {}}
          revealUrl={url}
          onRevealSettled={settled}
        />
      </div>,
    );
    await expect.element(screen.getByText("Linked reply", { exact: true })).toBeVisible();
    await vi.waitFor(() => expect(settled).toHaveBeenCalledWith(url));
    const target = screen.container.querySelector("[data-pr-link-target=true]");
    expect(target?.textContent).toContain("Linked reply");
    expect(document.activeElement).toBe(target);
    await screen.rerender(
      <div style={{ height: 600 }}>
        <PullRequestTimelineTab
          scrollerRef={() => {}}
          detail={linkedDetail}
          environmentId={EnvironmentId.make("environment")}
          reference={hugeDetail}
          order="oldest"
          onOpenCommit={() => {}}
          onRefresh={() => {}}
          onRevealSettled={settled}
        />
      </div>,
    );
    await expect.element(screen.getByText("Linked reply", { exact: true })).toBeVisible();
  },
);

it("keeps an unsaved comment edit when a new comment arrives on refresh", async () => {
  const comment = (id: string, login: string, body: string, createdAt: string) => ({
    id,
    kind: "issue-comment" as const,
    author: { login, name: null, avatarUrl: null },
    body,
    createdAt,
    url: `${detail.url}#issuecomment-${id}`,
    path: null,
    reviewState: null,
  });
  const mine = comment("1", "author", "Original words", "2026-10-01T00:00:00Z");
  const conversation = (comments: PullRequestDetailView["comments"]): PullRequestDetailView => ({
    ...detail,
    commits: [],
    comments,
    commentCount: comments.length,
    capabilities: { ...detail.capabilities, edit: { changeRequest: false, comment: true } },
  });
  const timeline = (view: PullRequestDetailView) => (
    <div style={{ height: 600 }}>
      <PullRequestTimelineTab
        scrollerRef={() => {}}
        detail={view}
        environmentId={EnvironmentId.make("environment")}
        reference={detail}
        order="newest"
        onOpenCommit={() => {}}
        onRefresh={() => {}}
      />
    </div>
  );
  await using screen = await render(timeline(conversation([mine])));
  await screen.getByText("1 comment", { exact: true }).click();
  await screen.getByRole("button", { name: "Edit comment", exact: true }).click();
  const input = () => screen.getByRole("textbox", { name: "Edit comment" });
  await input().fill("Unsaved words");

  await screen.rerender(
    timeline(
      conversation([mine, comment("2", "teammate", "A new comment", "2026-10-01T00:05:00Z")]),
    ),
  );

  await expect.element(screen.getByText("2 comments", { exact: true })).toBeVisible();
  await expect.element(input()).toHaveValue("Unsaved words");
});

it("comes back at the scroll position it left when remounted, as after a thread switch", async () => {
  const timeline = (scrollerRef: (node: HTMLElement | null) => void) => (
    <div style={{ height: 600 }}>
      <PullRequestTimelineTab
        scrollerRef={scrollerRef}
        detail={hugeDetail}
        // Its own environment: positions persist per pull request for the session.
        environmentId={EnvironmentId.make("remount-environment")}
        reference={hugeDetail}
        order="oldest"
        onOpenCommit={() => {}}
        onRefresh={() => {}}
      />
    </div>
  );
  {
    let scroller: HTMLElement | null = null;
    await using screen = await render(timeline((node) => (scroller = node ?? scroller)));
    await expect.element(screen.getByText("Commit number 0")).toBeVisible();
    scroller!.scrollTop = 4000;
    scroller!.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(scroller!.scrollTop).toBe(4000));
  }

  let remounted: HTMLElement | null = null;
  await using screen = await render(timeline((node) => (remounted = node ?? remounted)));
  await expect.element(screen.getByText(/Commit number/).first()).toBeVisible();
  await vi.waitFor(() => expect(remounted!.scrollTop).toBe(4000));
});

it("comes back with an opened conversation still open when remounted, as after a thread switch", async () => {
  const comments = Array.from({ length: 15 }, (_, index) => ({
    id: `${index}`,
    kind: "issue-comment" as const,
    author: { login: "teammate", name: null, avatarUrl: null },
    body: `Note ${index}`,
    createdAt: new Date(Date.UTC(2026, 9, 1, 0, index)).toISOString(),
    url: `${detail.url}#issuecomment-${index}`,
    path: null,
    reviewState: null,
  }));
  const view = { ...detail, commits: [], comments, commentCount: comments.length };
  const timeline = (scrollerRef: (node: HTMLElement | null) => void) => (
    <div style={{ height: 300 }}>
      <PullRequestTimelineTab
        scrollerRef={scrollerRef}
        detail={view}
        // Its own environment: positions persist per pull request for the session.
        environmentId={EnvironmentId.make("disclosure-environment")}
        reference={detail}
        order="oldest"
        onOpenCommit={() => {}}
        onRefresh={() => {}}
      />
    </div>
  );
  {
    let scroller: HTMLElement | null = null;
    await using screen = await render(timeline((node) => (scroller = node ?? scroller)));
    await screen.getByText("15 comments", { exact: true }).click();
    await expect.element(screen.getByText("Note 14", { exact: true })).toBeInTheDocument();
    // The list measures the opened group after it renders.
    await vi.waitFor(() => expect(scroller!.scrollHeight).toBeGreaterThan(600));
    scroller!.scrollTop = 122;
    scroller!.dispatchEvent(new Event("scroll"));
    await vi.waitFor(() => expect(scroller!.scrollTop).toBe(122));
  }

  let remounted: HTMLElement | null = null;
  await using screen = await render(timeline((node) => (remounted = node ?? remounted)));
  await expect.element(screen.getByText("Note 14", { exact: true })).toBeInTheDocument();
  await vi.waitFor(() => expect(remounted!.scrollTop).toBe(122));
});
