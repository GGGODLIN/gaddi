import { describe, expect, it } from "vitest";

import { fixtureRows, loadLabels } from "../../test/surface-corpus";
import { parseAnsi } from "../ansi";
import { splitLines, type StyledLine } from "../blocks";
import { inputFrameOf, surfaceOfScreen } from "./fold";
import { findInputFrame, pastPrompt } from "./frame";
import { requireProfile } from "./profile";

// THE RULE A SCROLLED BOX MAY NEVER BREAK: the rows a person wrote never free a screen that a dialog holds. A box
// past its prompt row is known by its edges alone, which a transcript can hold too, so every Claude Code dialog in
// the corpus is put over such a box, under it and between its edges, with a wrapped prompt's echo over it all and
// drafts of several lengths in it. Each screen is judged against the same one without the person's rows.

const IDLE = requireProfile("claude").idle;
const styled = (lines: readonly string[]): StyledLine[] => splitLines(parseAnsi(lines.join("\n")));
const ECHO = styled(["❯ I am working on the release notes for the new", "  desktop app. Please just say ready now.", "", "● Ready.", ""]);
const EDGE = styled([`─── ↑ 5 more ${"─".repeat(47)}`]);
const BOTTOM = styled(["─".repeat(60)]);
const PLAIN = styled(["  and the last words of the draft"]);
// Four rows: a gap that long ends the run of rows a dialog is looked for in.
const DRAFTS = [styled(["  1. Update the docs", "  2. Run the tests"]), styled(["  the first words in view,", "  more of the same draft,", "  1. Update the docs", "  2. Run the tests"])];
const FOOTS = [styled(["  ⏵⏵ bypass permissions on (shift+tab to cycle)"]), styled(["  Opus · 12% context", "  ⏵⏵ bypass permissions on (shift+tab to cycle)"])];
const read = (rows: StyledLine[]) => surfaceOfScreen({ seq: 0, source: "screen", at: 0, revision: 1, rows, ask: null }, IDLE);
const free = (rows: StyledLine[]): boolean => inputFrameOf(rows, IDLE) !== null && read(rows).surface.modal === "none";
const scrolledBox = (rows: StyledLine[]): boolean => {
  const found = findInputFrame(rows, IDLE);
  return found !== null && pastPrompt(found);
};

const blank = (row: StyledLine): boolean => row.segments.every((segment) => segment.text.trim() === "");
/** The dialog's own rows: the capture's last rows, from two starts down, since a dialog may be cut at its top. */
function cuts(rows: StyledLine[]): StyledLine[][] {
  let end = rows.length;
  while (end > 0 && blank(rows[end - 1]!)) end--;
  return [4, 14].filter((n) => n <= end).map((n) => rows.slice(end - n, end));
}

const dialogs = Object.entries(loadLabels().fixtures)
  .filter(([name, label]) => name.startsWith("claude") && label.state === "dialog")
  .flatMap(([name]) => cuts(fixtureRows(name)).map((rows) => ({ name: `${name} ${String(rows.length)}`, rows })))
  .filter(({ rows }) => read(rows).surface.modal !== "none");

describe("a dialog near a scrolled box", () => {
  it.each([
    ["over the box", (dialog: StyledLine[], draft: StyledLine[], foot: StyledLine[]) => [...dialog, ...EDGE, ...draft, ...BOTTOM, ...foot]],
    ["under the box", (dialog: StyledLine[], draft: StyledLine[]) => [...EDGE, ...draft, ...BOTTOM, ...dialog]],
  ] as const)("%s is hidden by no echo and no draft of the person's", (_place, draw) => {
    const wrong: string[] = [];
    let met = 0;
    for (const { name, rows } of dialogs) {
      for (const foot of FOOTS) {
        if (free(draw(rows, PLAIN, foot))) continue;
        for (const draft of DRAFTS) {
          const screen = [...ECHO, ...draw(rows, draft, foot)];
          if (!scrolledBox(screen)) continue;
          met++;
          if (free(screen)) wrong.push(name);
        }
      }
    }
    expect(wrong).toEqual([]);
    expect(met).toBeGreaterThan(100);
  });

  it("between its edges is a dialog by any sign but bare numbered rows, which a draft may hold", () => {
    const wrong: string[] = [];
    let met = 0;
    for (const { name, rows } of dialogs) {
      const cues = read(rows).cues?.cues ?? [];
      if (cues.every((cue) => cue.kind === "numbered-list")) continue;
      const screen = [...ECHO, ...EDGE, ...rows, ...BOTTOM, ...FOOTS[0]!];
      if (!scrolledBox(screen)) continue;
      met++;
      if (free(screen)) wrong.push(name);
    }
    expect(wrong).toEqual([]);
    expect(met).toBeGreaterThan(50);
  });

  it("with no dialog on the screen the same rows are the box", () => {
    for (const draft of [PLAIN, ...DRAFTS]) for (const foot of FOOTS) expect(inputFrameOf([...ECHO, ...EDGE, ...draft, ...BOTTOM, ...foot], IDLE)?.scrolled).toBe(true);
  });
});
