import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { act, render } from "../../../test/render";
import { RightPanelSheet } from "../RightPanelSheet";
import { DiffCommentAnnotation } from "./DiffCommentAnnotation";

it("sends a line comment to the agent with Cmd+Enter while preserving the review button", async () => {
  const review = vi.fn();
  const agent = vi.fn();
  await using screen = await render(
    <DiffCommentAnnotation
      kind="draft"
      rangeLabel="a.ts:1"
      text=""
      onCancel={() => {}}
      onComment={review}
      submitLabel="Add to review"
      secondaryAction={{ label: "Add to agent", submitOnShortcut: true, onAction: agent }}
    />,
  );
  const input = screen.getByRole("textbox");
  await input.fill("Please explain this line");
  await input.click();
  await userEvent.keyboard("{Meta>}{Enter}{/Meta}");
  expect(agent).toHaveBeenCalledExactlyOnceWith("Please explain this line");
  expect(review).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Add to review", exact: true }).click();
  expect(review).toHaveBeenCalledExactlyOnceWith("Please explain this line");
});

it.each(["textbox", "button"] as const)(
  "Escape from a diff comment %s cancels the comment without closing the right panel sheet",
  async (target) => {
    const onCloseSheet = vi.fn();
    function Draft() {
      const [open, setOpen] = useState(true);
      if (!open) return null;
      return (
        <DiffCommentAnnotation
          kind="draft"
          rangeLabel="3"
          text=""
          focusOnMount={false}
          onCancel={() => setOpen(false)}
          onComment={() => {}}
        />
      );
    }
    await using _screen = await render(
      <RightPanelSheet animationDurationMs={0} open onClose={onCloseSheet}>
        <Draft />
      </RightPanelSheet>,
    );
    const draft = page.getByRole("textbox", { name: "Comment on lines 3" });
    await act(() => (draft.element() as HTMLElement).focus());
    if (target === "button") {
      await userEvent.tab();
      await expect.element(page.getByRole("button", { name: "Cancel" })).toHaveFocus();
    }

    await userEvent.keyboard("{Escape}");
    expect(onCloseSheet).not.toHaveBeenCalled();
    await expect.element(draft).not.toBeInTheDocument();

    await userEvent.keyboard("{Escape}");
    expect(onCloseSheet).toHaveBeenCalledOnce();
  },
);

const RTL_COMMENT_WITH_CODE = "استخدم `const user = await fetchUser(id)` هنا";

it("lays a right-to-left diff comment draft with inline code out right to left", async () => {
  await using _screen = await render(
    <DiffCommentAnnotation
      kind="draft"
      rangeLabel="3"
      text={RTL_COMMENT_WITH_CODE}
      focusOnMount={false}
      onTextChange={() => {}}
      onCancel={() => {}}
      onComment={() => {}}
    />,
  );
  await expect
    .element(page.getByRole("textbox", { name: "Comment on lines 3" }))
    .toHaveAttribute("dir", "rtl");
});

it("lays a right-to-left diff comment with inline code out right to left", async () => {
  await using _screen = await render(
    <DiffCommentAnnotation
      kind="comment"
      rangeLabel="3"
      text={RTL_COMMENT_WITH_CODE}
      onCancel={() => {}}
      onComment={() => {}}
    />,
  );
  await expect.element(page.getByText(RTL_COMMENT_WITH_CODE)).toHaveAttribute("dir", "rtl");
});
