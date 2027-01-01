// A message that is only `?`. Typed into an empty box it is a key of Claude Code's: it opens the shortcut panel
// and puts nothing in the box (live, 2.1.358 over Herdr and herdr-core, 2026-12-29). The panel is nine rows or
// more at 80 columns, so every later send read an unknown screen and was refused. `? ` in one write is text.

import { describe, expect, test } from "bun:test";
import { withKeyText } from "./protocol.ts";
import { FakePane, OFFERED, rig, useScratchDir } from "./protocol.rig.ts";

useScratchDir();

const PANEL = [
  "  ! for shell mode      esc twice to clear input       ctrl+shift+_ to undo",
  "  / for commands        shift+tab to cycle modes       ctrl+z to suspend",
  "  @ for file paths      ctrl+o to see full transcript  ctrl+v to paste images",
  "  /btw for side         ctrl+t to toggle tasks         opt+p to switch model",
  "  question              backslash (\\) then enter to    ctrl+s to stash prompt",
  "  shift+← to select     add a line                     ctrl+g to edit in",
  "  text                                                 $EDITOR",
  "  ctrl+] to open the                                   /keybindings to",
  "  link at the cursor                                   customize",
];

/** A Claude pane where a typed `?` in an empty box opens the panel, and any other text closes it. */
function helpPane(): FakePane {
  const pane = new FakePane("claude");
  const footer = pane.status;
  const type = pane.typeText;
  pane.typeText = (id, text) => {
    const opens = text === "?" && pane.box === "";
    pane.status = opens ? PANEL : footer;
    return type(id, opens ? "" : text);
  };
  return pane;
}

describe("a message Claude Code would take for a key", () => {
  // `false`: herdr-core, which types and has no paste. `true`: Herdr's framed paste of a whole text.
  test.each([false, true])("is sent as text, and the next message goes too (paste: %p)", async (paste) => {
    const pane = helpPane();
    pane.pasteText = pane.typeText;
    const { send } = rig({ pane, ...(paste ? { block: true } : { paste: false }), version: "2.1.358" });
    expect((await send("?")).receipt).toMatchObject({ outcome: "sent" });
    expect(pane.transcript.at(-1)).toContain("?");
    expect(pane.status).not.toBe(PANEL);
    expect((await send("go on")).receipt).toMatchObject({ outcome: "sent" });
  });

  test("is text in place of a draft too", async () => {
    const pane = helpPane();
    pane.box = "old draft";
    const { send } = rig({ pane, paste: false, version: "2.1.358" });
    expect((await send("?", { mode: "replace", rowsHash: OFFERED })).receipt).toMatchObject({ outcome: "sent" });
    expect(pane.transcript.at(-1)).toContain("?");
    expect(pane.status).not.toBe(PANEL);
  });

  test("a question with words is typed as it is", async () => {
    const pane = helpPane();
    const { send } = rig({ pane, paste: false, version: "2.1.358" });
    expect((await send("why?")).receipt).toMatchObject({ outcome: "sent" });
    expect(pane.calls.some((call) => call.includes("why? "))).toBe(false);
  });

  test("only a message that is the key and nothing else, and only where the box is empty by then", async () => {
    const match = await rig().deps.profile("claude");
    const request = { id: "req-key-000001", text: " ? ", mode: "send" } as const;
    expect(withKeyText(request, match).text).toBe("? ");
    expect(withKeyText({ ...request, mode: "replace" }, match).text).toBe("? ");
    for (const mode of ["submit", "discard", "append"] as const) expect(withKeyText({ ...request, mode }, match).text).toBe(" ? ");
    expect(withKeyText({ ...request, text: "??" }, match).text).toBe("??");
    expect(withKeyText(request, null).text).toBe(" ? ");
  });
});
