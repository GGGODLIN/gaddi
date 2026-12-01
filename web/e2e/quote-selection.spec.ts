import { expect, test, type Page } from "@playwright/test";

import { en } from "@/lib/i18n/messages/en";
import { fixtureSnapshot } from "@/test/handlers";
import { fixtureQuoteChat } from "@/test/quote-fixture";

import { installApiStub, pinLocale } from "./fixtures/api";

const QUOTE = { name: en["quote.selection"] };
const ACTIONS = { name: en["pins.action.more"] };
const SELECT_TEXT = { name: en["pins.action.selectText"], exact: true };
const REPLY_BOX = { name: en["composer.placeholder.reply"] };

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
  await pinLocale(page, "en");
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
  const quote = page.getByRole("button", QUOTE);
  await page.getByText("The first paragraph explains the plan.").tap();
  await page.getByRole("button", ACTIONS).nth(1).tap();
  await page.getByRole("button", SELECT_TEXT).tap();
  const sheet = page.getByRole("dialog", { name: en["pins.sheet.kind.reply"] });
  await expect(sheet).toBeVisible();
  await expect(quote).toHaveCount(0);
  await select(page, "first paragraph", 0, "- one bullet");
  // A finger, not a mouse: the passage is taken when the finger lands (components/quote-selection.tsx).
  await sheet.getByRole("button", QUOTE).tap();
  await expect(sheet).toHaveCount(0);
  const box = page.getByRole("textbox", REPLY_BOX);
  await expect(box).toHaveValue(
    "> first paragraph explains the plan.\n>\n> The second paragraph names a `file.ts` chip.\n>\n> - one bullet\n\n",
  );
  await expect(quote).toHaveCount(0);
});

test("the sheet of the operator's own turn offers no Quote", async ({ page }) => {
  await page.getByText("what is the plan?").tap();
  await page.getByRole("button", ACTIONS).first().tap();
  await page.getByRole("button", SELECT_TEXT).tap();
  const sheet = page.getByRole("dialog", { name: en["pins.sheet.kind.user"] });
  await expect(sheet).toBeVisible();
  await select(page, "what is the plan?", 0, "what is the plan?");
  await expect(sheet.getByRole("button", { name: en["pins.action.copyAll"] })).toBeVisible();
  await expect(page.getByRole("button", QUOTE)).toHaveCount(0);
});

test.describe("desk, mouse", () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false });

  test("a selection across a reply's paragraphs and list lands in the draft as one quote", async ({ page }) => {
    const quote = page.getByRole("button", QUOTE);
    await expect(quote).toHaveCount(0);
    await select(page, "first paragraph", 0, "one bullet");
    await quote.click();
    const box = page.getByRole("textbox", REPLY_BOX);
    await expect(box).toHaveValue(
      "> first paragraph explains the plan.\n>\n> The second paragraph names a file.ts chip.\n>\n> one bullet\n\n",
    );
    await expect(box).toBeFocused();
    await expect(quote).toHaveCount(0);
  });

  test("the operator's own turn and a drag across two replies offer nothing", async ({ page }) => {
    const quote = page.getByRole("button", QUOTE);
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
