import type { PullRequestGrowthPoint } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";

const chartWidth = 350;
const chartHeight = 110;

function changedLines(point: PullRequestGrowthPoint) {
  return point.additions + point.deletions;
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
  const [metric, setMetric] = useState<"files" | "lines">("files");
  const samples = (points ?? []).map((point) => ({
    point,
    value: metric === "files" ? point.changedFiles : changedLines(point),
  }));
  const max = Math.max(...samples.map(({ value }) => value), 1);
  const step = 292 / Math.max(samples.length - 1, 1);
  const plot = samples.map(({ point, value }, index) => ({
    point,
    x: 46 + index * step,
    y: 88 - (value / max) * 72,
  }));
  let jump: { index: number; delta: number; before: number; after: number } | null = null;
  for (const [index, sample] of samples.entries()) {
    const after = sample.value;
    const before = samples[index - 1]?.value;
    if (before !== undefined && after - before > (jump?.delta ?? 0)) {
      jump = { index, delta: after - before, before, after };
    }
  }
  const jumpCommit = jump === null ? undefined : points?.[jump.index];
  const showPlot = plot.length > 1;
  const axisLabel = (step: number) => Math.round(max * step).toLocaleString();

  return (
    <section
      aria-label={gt("PR growth")}
      className="rounded-lg border border-border/60 px-3 py-2.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          <T>PR growth</T>
        </h3>
        {showPlot ? (
          <div className="flex gap-1" aria-label={gt("Growth metric")}>
            <Button
              size="xs"
              variant={metric === "files" ? "secondary" : "ghost-muted"}
              aria-pressed={metric === "files"}
              onClick={() => setMetric("files")}
            >
              <T>Files</T>
            </Button>
            <Button
              size="xs"
              variant={metric === "lines" ? "secondary" : "ghost-muted"}
              aria-pressed={metric === "lines"}
              onClick={() => setMetric("lines")}
            >
              <T>Changed lines</T>
            </Button>
          </div>
        ) : null}
      </div>
      {showPlot ? (
        <>
          <div className="relative mx-auto max-w-[350px]">
            <svg
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="block w-full"
              role="img"
              aria-label={
                metric === "files"
                  ? gt("Changed files after each commit")
                  : gt("Changed lines after each commit")
              }
            >
              {[1, 0.5, 0].map((step) => {
                const y = 88 - step * 72;
                return (
                  <g key={step}>
                    <line x1="46" y1={y} x2="338" y2={y} className="stroke-border/80" />
                    <text x="0" y={y + 3} className="fill-muted-foreground text-3xs">
                      {axisLabel(step)}
                    </text>
                  </g>
                );
              })}
              <polyline
                points={plot.map(({ x, y }) => `${x},${y}`).join(" ")}
                fill="none"
                className="stroke-primary"
                strokeWidth={2}
              />
              {plot.map(({ x, y, point }, index) => (
                <circle
                  key={point.oid}
                  cx={x}
                  cy={y}
                  r={jump?.index === index ? 5 : 3}
                  className="fill-primary"
                />
              ))}
              <text x="46" y="105" className="fill-muted-foreground text-3xs">
                <T>First commit</T>
              </text>
              <text x="338" y="105" textAnchor="end" className="fill-muted-foreground text-3xs">
                <T>Latest commit</T>
              </text>
            </svg>
            {plot.map(({ point, x, y }) => {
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
                      aria-label={`${commit}, ${files}, ${lines}`}
                      tabIndex={0}
                      className="absolute h-6 max-w-6 -translate-x-1/2 -translate-y-1/2 cursor-help rounded-full focus-visible:outline-2 focus-visible:outline-ring"
                      style={{
                        left: `${(x / chartWidth) * 100}%`,
                        top: `${(y / chartHeight) * 100}%`,
                        width: `${(step / chartWidth) * 100}%`,
                      }}
                    />
                  }
                  label={
                    <span className="flex flex-col">
                      <span className="font-mono">{commit}</span>
                      <span>{files}</span>
                      <span>{lines}</span>
                    </span>
                  }
                />
              );
            })}
          </div>
          {jump && jumpCommit ? (
            <div className="flex flex-wrap items-center justify-between gap-x-2 border-t border-border/60 pt-2">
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
            <div className="text-xs text-muted-foreground">
              <T>The diff did not grow after the first commit.</T>
            </div>
          )}
        </>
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
