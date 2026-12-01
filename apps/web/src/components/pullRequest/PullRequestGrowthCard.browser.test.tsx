import { expect, it } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { SharedTooltipProvider } from "../ui/shared-tooltip";
import { PullRequestGrowthCard } from "./PullRequestGrowthCard";

it("shows the hovered or focused commit's counts in either growth metric", async () => {
  const points = [
    { oid: "a".repeat(40), changedFiles: 17, additions: 60, deletions: 30 },
    { oid: "b".repeat(40), changedFiles: 17, additions: 70, deletions: 35 },
  ];
  await using screen = await render(
    <SharedTooltipProvider>
      <div className="w-72">
        <PullRequestGrowthCard points={points} pending={false} onOpenCommit={() => {}} />
      </div>
    </SharedTooltipProvider>,
  );
  await userEvent.hover(screen.getByRole("img", { name: /^Commit bbbbbbb/ }));
  await expect.element(page.getByText("17 files", { exact: true })).toBeVisible();
  await expect.element(page.getByText("70 additions, 35 deletions", { exact: true })).toBeVisible();

  await userEvent.click(screen.getByRole("button", { name: "Changed lines" }));
  await userEvent.keyboard("{Tab}");
  await expect.element(screen.getByRole("img", { name: /^Commit aaaaaaa/ })).toHaveFocus();
  await expect.element(page.getByText("60 additions, 30 deletions", { exact: true })).toBeVisible();
});
