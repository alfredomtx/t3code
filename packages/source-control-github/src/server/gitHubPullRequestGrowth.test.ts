import * as Effect from "effect/Effect";
import { expect, it } from "@effect/vitest";
import { readGitHubPullRequestGrowth } from "./gitHubPullRequestGrowth.ts";
import type { GitHubRestInput } from "./GitHubRest.ts";

const baseTip = "a".repeat(40);
const mergeBase = "b".repeat(40);
const first = "c".repeat(40);
const middle = "d".repeat(40);
const head = "e".repeat(40);
const olderBase = "f".repeat(40);

const stats = (additions: number, deletions: number) => ({ additions, deletions });
const compare = (base: string, files: ReadonlyArray<ReturnType<typeof stats>>) => ({
  merge_base_commit: { sha: base },
  files,
});

const input = {
  repositoryPath: "owner/repo",
  host: "github.com",
  number: 3,
  baseBranch: "main",
  commitOids: [first, middle, head],
};
const pull = {
  base: { sha: baseTip, ref: "main" },
  head: { sha: head },
  commits: 3,
  changed_files: 1,
  ...stats(15, 5),
};
const response = (body: unknown) =>
  Effect.succeed({
    status: 200,
    body: JSON.stringify(body),
    headers: {},
    truncated: false,
    invalidUtf8: false,
  });
function rest({ path }: GitHubRestInput, earlierBase = mergeBase) {
  switch (path) {
    case "repos/owner/repo/pulls/3":
      return response(pull);
    case `repos/owner/repo/compare/${baseTip}...${head}?per_page=1`:
      return response(compare(mergeBase, [stats(15, 5)]));
    case `repos/owner/repo/compare/${baseTip}...${first}?per_page=1`:
      return response(compare(earlierBase, [stats(100, 80)]));
    case `repos/owner/repo/compare/${baseTip}...${middle}?per_page=1`:
      return response(compare(mergeBase, [stats(100, 80), stats(5, 2)]));
    default:
      throw new Error(`Unexpected GitHub read: ${path}`);
  }
}

it.effect("keeps shrinking diffs in commit order", () =>
  Effect.gen(function* () {
    const result = yield* readGitHubPullRequestGrowth(rest, input);
    expect(result.points).toEqual([
      { oid: first, changedFiles: 1, ...stats(100, 80) },
      { oid: middle, changedFiles: 2, ...stats(105, 82) },
      { oid: head, changedFiles: 1, ...stats(15, 5) },
    ]);
  }),
);

it.effect(
  "keeps earlier PR snapshots when a later commit incorporates newer base-branch changes",
  () =>
    Effect.gen(function* () {
      const result = yield* readGitHubPullRequestGrowth(
        (request) => rest(request, olderBase),
        input,
      );
      expect(result.points).toEqual([
        { oid: first, changedFiles: 1, ...stats(100, 80) },
        { oid: middle, changedFiles: 2, ...stats(105, 82) },
        { oid: head, changedFiles: 1, ...stats(15, 5) },
      ]);
    }),
);

it.effect("does not report a series when the current comparison does not match the PR", () =>
  Effect.gen(function* () {
    const result = yield* readGitHubPullRequestGrowth(
      (request) =>
        request.path.endsWith("/pulls/3") ? response({ ...pull, changed_files: 2 }) : rest(request),
      input,
    );
    expect(result.points).toEqual([]);
  }),
);

it.effect("rejects a retargeted PR before reading comparisons for an old base", () =>
  Effect.gen(function* () {
    const result = yield* readGitHubPullRequestGrowth(({ path }) => {
      expect(path).toBe("repos/owner/repo/pulls/3");
      return response({ ...pull, base: { ...pull.base, ref: "release" } });
    }, input);
    expect(result.points).toEqual([]);
  }),
);
