import type { PullRequestGrowthPoint } from "@t3tools/contracts";
import { T, useGT } from "gt-react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

function GrowthChart({
  points,
  metric,
  onOpenCommit,
}: {
  points: ReadonlyArray<PullRequestGrowthPoint>;
  metric: "files" | "lines";
  onOpenCommit: (oid: string) => void;
}) {
  const gt = useGT();
  const samples = points.map((point) => {
    const value = metric === "files" ? point.changedFiles : point.additions + point.deletions;
    return { point, value, label: value.toLocaleString() };
  });
  const max = Math.max(...samples.map(({ value }) => value), 1);
  const labelWidth = Math.max(22, ...samples.map(({ label }) => label.length * 7 + 8));
  const minWidth = Math.max(176, labelWidth * samples.length);
  const inset = (labelWidth / 2 / minWidth) * 100;
  const step = (100 - 2 * inset) / Math.max(samples.length - 1, 1);
  const plot = samples.map((sample, index) => ({
    ...sample,
    x: inset + index * step,
    y: 86 - (sample.value / max) * 61,
  }));
  let jump: { index: number; delta: number; before: number; after: number } | null = null;
  for (const [index, sample] of samples.entries()) {
    const after = sample.value;
    const before = samples[index - 1]?.value;
    if (before !== undefined && after - before > (jump?.delta ?? 0)) {
      jump = { index, delta: after - before, before, after };
    }
  }
  const jumpCommit = jump === null ? undefined : points[jump.index];

  return (
    <section
      className="min-w-0"
      aria-label={
        metric === "files"
          ? gt("Changed files after each commit")
          : gt("Changed lines after each commit")
      }
    >
      <h4 className="text-xs font-medium">
        {metric === "files" ? <T>Files</T> : <T>Changed lines</T>}
      </h4>
      <div className="overflow-x-auto">
        <div style={{ minWidth }}>
          <div className="relative h-24">
            <svg
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="absolute inset-0 size-full"
              aria-hidden="true"
            >
              {[25, 55.5, 86].map((y) => (
                <line
                  key={y}
                  x1={inset}
                  x2={100 - inset}
                  y1={y}
                  y2={y}
                  className="stroke-border/80"
                  vectorEffect="non-scaling-stroke"
                />
              ))}
              <polyline
                points={plot.map(({ x, y }) => `${x},${y}`).join(" ")}
                fill="none"
                className="stroke-primary"
                strokeWidth={2}
                vectorEffect="non-scaling-stroke"
              />
            </svg>
            {plot.map(({ point, x, y, label }, index) => {
              const commit = gt("Commit {sha}", { sha: point.oid.slice(0, 7) });
              const files = gt("{count, plural, one {{count} file} other {{count} files}}", {
                count: point.changedFiles,
              });
              const lines = gt("{additions} additions, {deletions} deletions", {
                additions: point.additions.toLocaleString(),
                deletions: point.deletions.toLocaleString(),
              });
              return (
                <SharedTooltipTrigger
                  key={point.oid}
                  render={
                    <span
                      role="img"
                      aria-label={`${commit}, ${label}, ${files}, ${lines}`}
                      tabIndex={0}
                      className="absolute grid h-5 max-w-6 -translate-x-1/2 -translate-y-1/2 cursor-help place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                      style={{ left: `${x}%`, top: `${y}%`, width: `${step}%` }}
                    />
                  }
                  label={
                    <span className="flex flex-col">
                      <span className="font-mono">{commit}</span>
                      <span>{files}</span>
                      <span>{lines}</span>
                    </span>
                  }
                >
                  <span
                    aria-hidden="true"
                    className={
                      jump?.index === index
                        ? "size-2.5 rounded-full bg-primary"
                        : "size-1.5 rounded-full bg-primary"
                    }
                  />
                  <span
                    aria-hidden="true"
                    className="absolute bottom-[calc(50%+5px)] text-3xs font-medium tabular-nums"
                  >
                    {label}
                  </span>
                </SharedTooltipTrigger>
              );
            })}
          </div>
          <div className="flex justify-between gap-2 text-3xs text-muted-foreground">
            <T>First commit</T>
            <T>Latest commit</T>
          </div>
        </div>
      </div>
      {jump && jumpCommit ? (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2 border-t border-border/60 pt-2">
          <span className="flex flex-wrap items-baseline gap-x-1.5 text-xs">
            <strong className="font-medium">
              {metric === "files"
                ? gt(
                    "{count, plural, one {Biggest jump +{formatted} file} other {Biggest jump +{formatted} files}}",
                    { count: jump.delta, formatted: jump.delta.toLocaleString() },
                  )
                : gt(
                    "{count, plural, one {Biggest jump +{formatted} line} other {Biggest jump +{formatted} lines}}",
                    { count: jump.delta, formatted: jump.delta.toLocaleString() },
                  )}
            </strong>
            <span className="text-muted-foreground">
              {gt("{before} to {after}", {
                before: jump.before.toLocaleString(),
                after: jump.after.toLocaleString(),
              })}
            </span>
          </span>
          <Button size="xs" variant="ghost-muted" onClick={() => onOpenCommit(jumpCommit.oid)}>
            {gt("View {commit} in Code", { commit: jumpCommit.oid.slice(0, 7) })}
          </Button>
        </div>
      ) : (
        <div className="mt-2 text-xs text-muted-foreground">
          <T>The diff did not grow after the first commit.</T>
        </div>
      )}
    </section>
  );
}

export function PullRequestGrowthCard({
  points,
  pending,
  onOpenCommit,
}: {
  points: ReadonlyArray<PullRequestGrowthPoint> | undefined;
  pending: boolean;
  onOpenCommit: (oid: string) => void;
}) {
  const gt = useGT();
  return (
    <section
      aria-label={gt("PR growth")}
      className="@container rounded-lg border border-border/60 px-3 py-2.5"
    >
      <h3 className="text-sm font-medium">
        <T>PR growth</T>
      </h3>
      {points && points.length > 1 ? (
        <div className="mt-2 grid grid-cols-1 gap-4 @min-[376px]:grid-cols-2">
          <GrowthChart points={points} metric="files" onOpenCommit={onOpenCommit} />
          <GrowthChart points={points} metric="lines" onOpenCommit={onOpenCommit} />
        </div>
      ) : (
        <div className="pt-1 text-xs text-muted-foreground">
          {pending ? (
            <T>Loading commit comparisons…</T>
          ) : (
            <T>Commit comparisons are unavailable for this PR.</T>
          )}
        </div>
      )}
    </section>
  );
}
