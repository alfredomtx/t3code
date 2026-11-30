import type { PullRequestGrowthPoint } from "@t3tools/contracts";
import { T, useGT } from "gt-react";
import { useState } from "react";

import { Button } from "../ui/button";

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
  const values = (points ?? []).map((point) =>
    metric === "files" ? point.changedFiles : changedLines(point),
  );
  const max = Math.max(...values, 1);
  const plot = values.map((value, index) => ({
    x: 46 + (index / Math.max(values.length - 1, 1)) * 292,
    y: 88 - (value / max) * 72,
    value,
  }));
  let jump: { index: number; delta: number; before: number; after: number } | null = null;
  for (const [index, after] of values.entries()) {
    const before = values[index - 1];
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
          <svg
            viewBox="0 0 350 110"
            className="mx-auto block h-28 w-full"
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
            {plot.map(({ x, y, value }, index) => (
              <circle
                key={points?.[index]?.oid}
                cx={x}
                cy={y}
                r={jump?.index === index ? 5 : 3}
                className="fill-primary"
              >
                <title>
                  {gt("Commit {number}: {count}", {
                    number: index + 1,
                    count: value.toLocaleString(),
                  })}
                </title>
              </circle>
            ))}
            <text x="46" y="105" className="fill-muted-foreground text-3xs">
              <T>First commit</T>
            </text>
            <text x="338" y="105" textAnchor="end" className="fill-muted-foreground text-3xs">
              <T>Latest commit</T>
            </text>
          </svg>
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
