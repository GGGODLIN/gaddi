// A message that is only `?`. Typed into an empty box it is a key of Claude Code's: it opens the shortcut panel
// and puts nothing in the box (live, 2.1.358 over Herdr, 2026-12-29). The panel is nine rows or more at 80
// columns, so every later send read an unknown screen and was refused. Pasted, it is text.

import { describe, expect, test } from "bun:test";
import { parseProfile, ProfileError, requireProfile } from "../../web/src/lib/surface/profile.ts";
import { FakePane, rig, useScratchDir } from "./protocol.rig.ts";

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

/** The rig with Herdr's writes: a line is typed, and only the whole text can be one framed paste. */
function herdrRig(pane: FakePane) {
  pane.pasteText = pane.typeText;
  return rig({ pane, block: true, version: "2.1.358" });
}

describe("a message Claude Code would take for a key", () => {
  test("goes in as a paste, is sent, and the next message goes too", async () => {
    const pane = helpPane();
    const { send } = herdrRig(pane);
    expect((await send("?")).receipt).toMatchObject({ outcome: "sent" });
    expect(pane.transcript.at(-1)).toContain("?");
    expect(pane.status).not.toBe(PANEL);
    expect((await send("go on")).receipt).toMatchObject({ outcome: "sent" });
  });

  test("a question with words is typed as before", async () => {
    const pane = helpPane();
    let pastes = 0;
    const paste = pane.pasteBlock;
    pane.pasteBlock = (id, text) => {
      pastes++;
      return paste(id, text);
    };
    expect((await herdrRig(pane).send("why?")).receipt).toMatchObject({ outcome: "sent" });
    expect(pastes).toBe(0);
  });

  test("the profile names the text, and only with a measured paste", () => {
    const base = JSON.parse(JSON.stringify(requireProfile("claude")));
    expect(base.paste?.blockTexts).toEqual(["?"]);
    expect(() => parseProfile({ ...base, paste: { bracketed: true, blockTexts: ["?"] } })).toThrow(ProfileError);
    expect(() => parseProfile({ ...base, paste: { bracketed: true, block: true, blockTexts: [] } })).toThrow(ProfileError);
  });
});
