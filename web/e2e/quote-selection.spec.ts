import { expect, test, type Page } from "@playwright/test";

import { fixtureSnapshot } from "@/test/handlers";
import { fixtureQuoteChat } from "@/test/quote-fixture";

import { installApiStub } from "./fixtures/api";

// A script sets the selection: Playwright has no touch long-press that selects text, and the case
// is about what the page does with a selection, not how iOS makes one. With a sheet open, the
// selection is made in the sheet.
async function select(page: Page, from: string, fromOffset: number, to: string) {
  await page.evaluate(
    ([start, offset, end]) => {
      const root = document.querySelector("[role=dialog]") ?? document.body;
      const nodes: Node[] = [];
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) nodes.push(n);
      const first = nodes.find((n) => n.textContent?.includes(start));
      const last = nodes.find((n) => n.textContent?.includes(end));
      if (first === undefined || last === undefined) throw new Error(`no text node for ${start} / ${end}`);
      const range = document.createRange();
      range.setStart(first, first.textContent!.indexOf(start) + offset);
      range.setEnd(last, last.textContent!.indexOf(end) + end.length);
      const selection = document.getSelection();
      selection?.removeAllRanges();
      selection?.addRange(range);
    },
    [from, fromOffset, to] as const,
  );
}

test.beforeEach(async ({ page }) => {
  await installApiStub(page);
  // A pane that reported its session gets the Chat body, the one surface the button lives on.
  const snapshot = { ...fixtureSnapshot, agents: fixtureSnapshot.agents.map((a) => Object.assign({}, a, { hasSession: true })) };
  await page.route((url) => url.pathname === "/api/snapshot", (route) => route.fulfill({ json: snapshot }));
  await page.route((url) => /^\/api\/pane\/[^/]+\/chat$/.test(url.pathname), (route) =>
    route.fulfill({ json: fixtureQuoteChat }),
  );
  await page.goto("/pane/w1:p1");
  await page.getByText("The first paragraph explains the plan.").waitFor();
});

// On a touch screen a reply takes no selection in the stream; Select text opens the sheet with its text.
test("a passage selected in the Select text sheet lands in the draft as one quote", async ({ page }) => {
  const quote = page.getByRole("button", { name: "Quote" });
  await page.getByText("The first paragraph explains the plan.").click();
  await page.getByRole("button", { name: "Message actions" }).nth(1).click();
  await page.getByRole("button", { name: "Select text", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Reply" })).toBeVisible();
  await expect(quote).toHaveCount(0);
  await select(page, "first paragraph", 0, "- one bullet");
  await quote.click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const box = page.getByRole("textbox").last();
  await expect(box).toHaveValue(
    "> first paragraph explains the plan.\n>\n> The second paragraph names a `file.ts` chip.\n>\n> - one bullet\n\n",
  );
  await expect(quote).toHaveCount(0);
});

test("the sheet of the operator's own turn offers no Quote", async ({ page }) => {
  await page.getByText("what is the plan?").click();
  await page.getByRole("button", { name: "Message actions" }).first().click();
  await page.getByRole("button", { name: "Select text", exact: true }).click();
  await expect(page.getByRole("dialog", { name: "Your message" })).toBeVisible();
  await select(page, "what is the plan?", 0, "what is the plan?");
  await expect(page.getByRole("button", { name: "Copy all" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Quote" })).toHaveCount(0);
});

test.describe("desk, mouse", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false });

  test("a selection across a reply's paragraphs and list lands in the draft as one quote", async ({ page }) => {
    const quote = page.getByRole("button", { name: "Quote" });
    await expect(quote).toHaveCount(0);
    await select(page, "first paragraph", 0, "one bullet");
    await quote.click();
    const box = page.getByRole("textbox").last();
    await expect(box).toHaveValue(
      "> first paragraph explains the plan.\n>\n> The second paragraph names a file.ts chip.\n>\n> one bullet\n\n",
    );
    await expect(box).toBeFocused();
    await expect(quote).toHaveCount(0);
  });

  test("the operator's own turn and a drag across two replies offer nothing", async ({ page }) => {
    const quote = page.getByRole("button", { name: "Quote" });
    await select(page, "A later reply.", 0, "A later reply.");
    await expect(quote).toBeVisible();
    await select(page, "what is the plan?", 0, "what is the plan?");
    await expect(quote).toHaveCount(0);
    await select(page, "A later reply.", 0, "A later reply.");
    await expect(quote).toBeVisible();
    await select(page, "another bullet", 0, "A later reply.");
    await expect(quote).toHaveCount(0);
  });
});
