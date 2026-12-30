import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

import { fixtureRows, loadLabels } from "../../test/surface-corpus";
import { parseAnsi } from "../ansi";
import { splitLines, type StyledLine } from "../blocks";
import { typedIdle } from "./cues";
import { findInputFrame, rowText } from "./frame";
import { parseProfile, requireProfile } from "./profile";

// A box found by the typed text ({@link typedIdle}). The worst message is a dialog's own words, so each Codex dialog
// in the corpus, whole and cut at its top, is asked for with every text it could hold as a box: from each of its
// pointed rows down to each row under it.

const IDLE = requireProfile("codex").idle;
const POINTED = /^[›»] /u;
const dialogs = Object.entries(loadLabels().fixtures).filter(([name, label]) => name.startsWith("codex") && label.state === "dialog");

const styled = (text: string): StyledLine => splitLines(parseAnsi(text))[0]!;

function* textsOf(rows: readonly StyledLine[], from: number): Generator<string> {
  let text = rowText(rows[from]!).replace(POINTED, "");
  yield text;
  for (const row of rows.slice(from + 1)) yield (text += `\n${rowText(row)}`);
}

describe("a Codex box found by the text Collie typed", () => {
  it("is never a dialog, even when the text is the dialog's own words", () => {
    const wrong: string[] = [];
    let asked = 0;
    for (const [name] of dialogs) {
      const rows = fixtureRows(name);
      rows.forEach((row, from) => {
        if (!POINTED.test(rowText(row))) return;
        for (const cut of [rows, rows.slice(from)]) {
          for (const text of textsOf(cut, cut === rows ? from : 0)) {
            asked++;
            if (typedIdle(cut, IDLE, text) !== null) wrong.push(`${name}: ${JSON.stringify(text)}`);
          }
        }
      });
    }
    expect(wrong).toEqual([]);
    expect(asked).toBeGreaterThan(200);
  });

  it("is the box when it holds a numbered draft, and not when a word of it is another", () => {
    const rows = fixtureRows("codex--v0156-draft-blank-line.txt").map((row) => (rowText(row).startsWith("› ") ? styled(rowText(row).replace("› ", "› 1. ")) : row));
    expect(findInputFrame(rows, IDLE)).toBeNull();
    const text = "1. first paragraph\n\nsecond paragraph after a blank line";
    expect(typedIdle(rows, IDLE, text)).not.toBeNull();
    expect(typedIdle(rows, IDLE, text.replace("second", "next"))).toBeNull();
  });
});

it("a profile whose typed prompt names no draft is refused: the compare would miss the prompt row", () => {
  const profile = readFileSync(join(import.meta.dirname, "profiles", "codex.json"), "utf8");
  expect(() => parseProfile(JSON.parse(profile))).not.toThrow();
  expect(() => parseProfile(JSON.parse(profile.replace(/("typedPrompt": )"[^"]*"/u, '$1"^[›»] .*$"')))).toThrow(/draft/u);
});
