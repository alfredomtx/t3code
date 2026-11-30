import { NonNegativeInt } from "@t3tools/contracts";
import { isCommitSha } from "@t3tools/source-control-core/server/pullRequestUtils";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { GitHubRest } from "./GitHubRest.ts";

const revision = Schema.Struct({ sha: Schema.String });
const lineCounts = Schema.Struct({
  additions: NonNegativeInt,
  deletions: NonNegativeInt,
});
const decodePull = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      base: Schema.Struct({ ...revision.fields, ref: Schema.String }),
      head: revision,
      commits: NonNegativeInt,
      changed_files: NonNegativeInt,
      ...lineCounts.fields,
    }),
  ),
);
const decodeComparison = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      merge_base_commit: revision,
      files: Schema.Array(lineCounts),
    }),
  ),
);

const MAX_COMMITS = 30;
const COMPARE_FILE_LIMIT = 300;

export const readGitHubPullRequestGrowth = Effect.fn("readGitHubPullRequestGrowth")(function* (
  rest: GitHubRest["Service"]["rest"],
  input: {
    host: string;
    repositoryPath: string;
    number: number;
    baseBranch: string;
    commitOids: ReadonlyArray<string>;
  },
) {
  const { commitOids, repositoryPath } = input;
  const head = commitOids.at(-1);
  if (
    head === undefined ||
    commitOids.length < 2 ||
    commitOids.length > MAX_COMMITS ||
    new Set(commitOids).size !== commitOids.length ||
    !commitOids.every(isCommitSha)
  ) {
    return { points: [] };
  }

  const get = (path: string) =>
    rest({
      host: input.host,
      operation: "getPullRequestGrowth",
      path: `repos/${repositoryPath}/${path}`,
    });
  const pullResponse = yield* get(`pulls/${input.number}`);
  const pull = decodePull(pullResponse.body);
  if (
    pullResponse.truncated ||
    Option.isNone(pull) ||
    pull.value.base.ref !== input.baseBranch ||
    pull.value.head.sha !== head ||
    pull.value.commits !== commitOids.length ||
    !isCommitSha(pull.value.base.sha)
  ) {
    return { points: [] };
  }

  const compare = (base: string, oid: string) =>
    get(`compare/${base}...${oid}?per_page=1`).pipe(
      Effect.map((response) => {
        if (response.truncated) return null;
        const comparison = decodeComparison(response.body);
        if (Option.isNone(comparison)) return null;
        const { merge_base_commit: mergeBase, files } = comparison.value;
        if (!isCommitSha(mergeBase.sha) || files.length >= COMPARE_FILE_LIMIT) return null;
        return {
          mergeBase: mergeBase.sha,
          point: {
            oid,
            changedFiles: files.length,
            additions: files.reduce((total, file) => total + file.additions, 0),
            deletions: files.reduce((total, file) => total + file.deletions, 0),
          },
        };
      }),
    );

  const tip = yield* compare(pull.value.base.sha, head);
  if (
    tip === null ||
    tip.point.changedFiles !== pull.value.changed_files ||
    tip.point.additions !== pull.value.additions ||
    tip.point.deletions !== pull.value.deletions
  ) {
    return { points: [] };
  }

  const earlier = yield* Effect.forEach(
    commitOids.slice(0, -1),
    (oid) => compare(tip.mergeBase, oid),
    { concurrency: 3 },
  );
  const points = [];
  for (const entry of earlier) {
    // GitHub uses a three-dot comparison and silently picks another base if needed.
    if (entry === null || entry.mergeBase !== tip.mergeBase) return { points: [] };
    points.push(entry.point);
  }
  return { points: [...points, tip.point] };
});
