import { describe, expect, it } from "vitest";

import { fixtureRows, loadLabels } from "../../test/surface-corpus";
import { parseAnsi } from "../ansi";
import { splitLines, type StyledLine } from "../blocks";
import { inputFrameOf, surfaceOfScreen } from "./fold";
import { findInputFrame, pastPrompt } from "./frame";
import { requireProfile } from "./profile";

// THE RULE A SCROLLED BOX MAY NEVER BREAK: a screen with a dialog on it is not free, whatever stands around the
// dialog. A box past its prompt row is known by its edges alone, which a transcript can hold too, so every Claude
// Code dialog in the corpus is put under such a box, and between its two edges, with the rows a person writes
// (a wrapped prompt's echo, a list in the draft) in the places the check leaves out.

const IDLE = requireProfile("claude").idle;
const RULE = "─".repeat(60);
const styled = (lines: readonly string[]): StyledLine[] => splitLines(parseAnsi(lines.join("\n")));
const ECHO = styled(["❯ I am working on the release notes for the new", "  desktop app. Please just say ready now.", "", "● Ready.", ""]);
const EDGE = styled([`─── ↑ 5 more ${"─".repeat(47)}`]);
const TAILS = [styled(["  and the last words of the draft"]), styled(["  1. Update the docs", "  2. Run the tests"])];
const BOTTOM = styled([RULE]);
const STATUS = styled(["  ⏵⏵ bypass permissions on (shift+tab to cycle)"]);
const free = (rows: StyledLine[]): boolean => surfaceOfScreen({ seq: 0, source: "screen", at: 0, revision: 1, rows, ask: null }, IDLE).surface.modal === "none";

const blank = (row: StyledLine): boolean => row.segments.every((segment) => segment.text.trim() === "");
/** The dialog's own rows: the capture's last rows, from each start down, since a dialog may be cut at its top. */
function tails(rows: StyledLine[]): StyledLine[][] {
  let end = rows.length;
  while (end > 0 && blank(rows[end - 1]!)) end--;
  return [4, 6, 9, 14, 24].filter((n) => n <= end).map((n) => rows.slice(end - n, end));
}

const dialogs = Object.entries(loadLabels().fixtures).filter(([name, label]) => name.startsWith("claude") && label.state === "dialog");

describe("a dialog near the edges of a scrolled box", () => {
  it("is never read as a free box, under it or between its edges", () => {
    const wrong: string[] = [];
    const met = { under: 0, inside: 0 };
    for (const [name] of dialogs) {
      for (const dialog of tails(fixtureRows(name))) {
        // A cut that no longer reads as a dialog on its own says nothing about the rule.
        if (free(dialog) || surfaceOfScreen({ seq: 0, source: "screen", at: 0, revision: 1, rows: dialog, ask: null }, IDLE).cues?.strength !== "strong") continue;
        for (const tail of TAILS) {
          const under = [...ECHO, ...EDGE, ...tail, ...BOTTOM, ...dialog];
          const inside = [...ECHO, ...EDGE, ...dialog, ...BOTTOM, ...STATUS];
          for (const [place, rows] of [["under", under], ["inside", inside]] as const) {
            const found = findInputFrame(rows, IDLE);
            // A cut can hold a whole box of its own, with its prompt row in view: another rule's screen.
            if (found === null || !pastPrompt(found)) continue;
            met[place]++;
            if (free(rows)) wrong.push(`${place} ${name} ${String(dialog.length)}`);
          }
        }
      }
    }
    expect(wrong).toEqual([]);
    // The case is real: the edges did make a box around or over these dialogs.
    expect(met.under).toBeGreaterThan(20);
    expect(met.inside).toBeGreaterThan(20);
  });

  it("the same edges with no dialog make the box, under the person's own echo and around their own list", () => {
    for (const tail of TAILS) expect(inputFrameOf([...ECHO, ...EDGE, ...tail, ...BOTTOM, ...STATUS], IDLE)?.scrolled).toBe(true);
  });
});
