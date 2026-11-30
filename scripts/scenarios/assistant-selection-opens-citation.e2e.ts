/// <reference lib="dom" />
import { expect } from "e2e";

import { test, WEB } from "./t3.ts";

test(
  "Selecting assistant text opens an unsent citation comment",
  WEB,
  async ({ t3, browser, screen, app }) => {
    const text = "first fixture turn complete";
    const project = await t3.project("demo");
    const thread = await t3.thread({
      project,
      title: "Cite assistant text",
      messages: ["Show the result"],
    });
    await t3.open(thread);
    await expect(
      browser.locator("[data-assistant-citation-source]").filter({ hasText: text }),
    ).toBeVisible();

    const points = await browser.evaluate((phrase) => {
      const source = Array.from(document.querySelectorAll("[data-assistant-citation-source]")).find(
        (element) => element.textContent?.includes(phrase),
      );
      if (!source) throw new Error("No rendered assistant response");
      const walker = document.createTreeWalker(source, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        if (node.textContent !== phrase) continue;
        const word = document.createRange();
        word.setStart(node, 0);
        word.setEnd(node, "first fixture turn".length);
        const box = word.getBoundingClientRect();
        return { start: box.left + 1, end: box.right - 1, y: box.top + box.height / 2 };
      }
      throw new Error("No rendered assistant passage");
    }, text);

    const comment = screen.getByLabel("Comment on selected text", { exact: true });
    await browser.mouse.move(points.start, points.y);
    await browser.mouse.down();
    await browser.mouse.move(points.end, points.y);
    await expect(comment).not.toBeVisible();
    await browser.mouse.up();
    await expect(comment).toBeVisible();
    await browser.keyboard.type("A follow-up question");
    await expect(comment).toHaveValue("A follow-up question");
    await app.screenshot("citation-comment-open");
    await browser.keyboard.press("Escape");
    await expect(comment).not.toBeVisible();
  },
);
