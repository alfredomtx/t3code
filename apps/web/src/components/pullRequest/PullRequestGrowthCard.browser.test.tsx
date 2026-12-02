import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { PullRequestGrowthCard } from "./PullRequestGrowthCard";

it("shows both charts and their point labels without waiting for hover", async () => {
  const points = [
    { oid: "a".repeat(40), changedFiles: 6, additions: 60, deletions: 30 },
    { oid: "b".repeat(40), changedFiles: 7, additions: 168, deletions: 86 },
  ];
  const onOpenCommit = vi.fn();
  await using screen = await render(
    <SharedTooltipProvider>
      <div className="w-[406px]">
        <PullRequestGrowthCard points={points} pending={false} onOpenCommit={onOpenCommit} />
      </div>
    </SharedTooltipProvider>,
  );
  const files = screen.getByRole("region", { name: "Changed files after each commit" });
  const lines = screen.getByRole("region", { name: "Changed lines after each commit" });
  await expect.element(files.getByText("6", { exact: true })).toBeVisible();
  await expect.element(files.getByText("7", { exact: true })).toBeVisible();
  await expect.element(lines.getByText("90", { exact: true })).toBeVisible();
  await expect.element(lines.getByText("254", { exact: true })).toBeVisible();
  const filesRect = files.element().getBoundingClientRect();
  const linesRect = lines.element().getBoundingClientRect();
  expect(linesRect.left).toBeGreaterThan(filesRect.right);
  expect(linesRect.top).toBe(filesRect.top);

  await userEvent.hover(lines.getByRole("img", { name: /^Commit bbbbbbb/ }));
  await expect
    .element(page.getByText("168 additions, 86 deletions", { exact: true }))
    .toBeVisible();
  await userEvent.keyboard("{Tab}");
  await expect.element(files.getByRole("img", { name: /^Commit aaaaaaa/ })).toHaveFocus();
  await expect.element(page.getByText("60 additions, 30 deletions", { exact: true })).toBeVisible();
  const codeButtons = screen.getByRole("button", { name: "View bbbbbbb in Code" });
  await expect.element(codeButtons).toHaveLength(2);
  await codeButtons.nth(0).click();
  await codeButtons.nth(1).click();
  expect(onOpenCommit.mock.calls).toEqual([[points[1]!.oid], [points[1]!.oid]]);
});

it("stacks the charts in a narrow panel and leaves room for dense point labels", async () => {
  const points = Array.from({ length: 20 }, (_, index) => ({
    oid: index.toString(16).padStart(40, "0"),
    changedFiles: index + 1,
    additions: 1234 + index,
    deletions: 0,
  }));
  await using screen = await render(
    <div className="w-72">
      <PullRequestGrowthCard points={points} pending={false} onOpenCommit={() => {}} />
    </div>,
  );
  const files = screen.getByRole("region", { name: "Changed files after each commit" });
  const lines = screen.getByRole("region", { name: "Changed lines after each commit" });
  expect(lines.element().getBoundingClientRect().top).toBeGreaterThan(
    files.element().getBoundingClientRect().bottom,
  );
  const first = lines.getByText((1234).toLocaleString(), { exact: true });
  const second = lines.getByText((1235).toLocaleString(), { exact: true });
  expect(first.element().getBoundingClientRect().right).toBeLessThan(
    second.element().getBoundingClientRect().left,
  );
  expect(lines.element().scrollWidth).toBe(lines.element().clientWidth);
});
