// Claude Code 2.1.357 lists a command with its other name after it (2026-12-23): a typed `/release-notes` shows
// `/changelog (release-notes)` over the box. Enter there runs the one command both names stand for.

import { describe, expect, it } from "vitest";

import { parseAnsi } from "../ansi";
import { splitLines } from "../blocks";
import { pointsAt } from "./command-list";
import { ownCommandList } from "./cues";
import { findInputFrame, rowText } from "./frame";
import { requireProfile } from "./profile";

const IDLE = requireProfile("claude").idle;
const LIST = IDLE.volatile.below.commandList!;
const RULE = "\u2500".repeat(80);

function listOver(typed: string, entries: readonly string[]) {
  const rows = splitLines(parseAnsi(["\u25cf Done.", "", ...entries, RULE, `\u276f\u00a0${typed}`, RULE, "  \u23f5\u23f5 bypass permissions on (shift+tab to cycle)"].join("\n")));
  const frame = findInputFrame(rows, IDLE);
  if (frame === null) throw new Error("no box");
  return ownCommandList(rows.map(rowText), frame, IDLE, rows);
}

describe("Claude Code's command list: a command with two names", () => {
  it("reads the other name, and Enter runs what was typed", () => {
    const read = listOver("/release-notes", ["  \u276f /changelog (release-notes)          View release notes"]);
    expect(read).toMatchObject({ pointed: "/changelog", pointedAlias: "/release-notes" });
    expect(pointsAt(read!, "/release-notes", LIST)).toBe(true);
    expect(pointsAt(read!, "/changelog", LIST)).toBe(true);
    expect(pointsAt(read!, "/release", LIST)).toBe(false);
  });

  it("not while the typed name is a command of its own on the list", () => {
    const read = listOver("/release-notes", ["  \u276f /changelog (release-notes)          View release notes", "    /release-notes                       A skill of the project"]);
    expect(read).toBeNull();
  });

  it("a description in round brackets is no other name", () => {
    const read = listOver("/notes", ["  \u276f /notes                               (user) Write notes"]);
    expect(read).toMatchObject({ pointed: "/notes" });
    expect(read!.pointedAlias).toBeUndefined();
  });

  it("a word in brackets with the description right after it is no other name", () => {
    const read = listOver("/user", ["  \u276f /notes (user) Write notes"]);
    expect(read).toBeNull();
  });

  it("a name with nothing after it, as a narrow pane cuts the row", () => {
    const read = listOver("/release-notes", ["  \u276f /changelog (release-notes)"]);
    expect(pointsAt(read!, "/release-notes", LIST)).toBe(true);
  });
});

// A name too long for the list's left column loses its START: Claude Code 2.1.358 at 80 columns drew
// `…erification-before-completion` for a typed `/verification-before-completion` (2026-12-29), and at 57
// `…ode-review (review)` for `/review`. The pointer was on the typed command, and it was never run.
describe("Claude Code's command list: a name cut at its start", () => {
  const CUT = "  \u276f \u2026erification-before-completion  Check the work before saying it is done.";
  const WRAPPED = "                                    (user)";

  it("is the typed command when its tail is all of the row's name", () => {
    const read = listOver("/verification-before-completion", [CUT, WRAPPED]);
    expect(read).toMatchObject({ pointed: "\u2026erification-before-completion" });
    expect(pointsAt(read!, "/verification-before-completion", LIST)).toBe(true);
  });

  it("the other name beside a cut one is still the whole of what was typed", () => {
    const read = listOver("/review", ["  \u276f \u2026ode-review (review)  Review a pull request"]);
    expect(read).toMatchObject({ pointedAlias: "/review" });
    expect(pointsAt(read!, "/review", LIST)).toBe(true);
    expect(pointsAt(read!, "/ode-review", LIST)).toBe(false);
  });

  it("is never a command that only looks like it", () => {
    const refused = (typed: string, entries: readonly string[]) => {
      const read = listOver(typed, entries);
      expect(read === null || !pointsAt(read, typed, LIST)).toBe(true);
    };
    // Half typed, another ending, and arguments behind the name.
    refused("/verification-before", [CUT]);
    refused("/verification-before-completions", [CUT]);
    refused("/verification-before-completion now", [CUT]);
    // The tail alone, with nothing hidden in front of it but the slash.
    refused("/erification-before-completion", [CUT]);
    // Two rows that could both be it: the pointer may be on the other one.
    refused("/verification-before-completion", [CUT, "    \u2026erification-before-completion  Another plugin's"]);
    // The whole name stands on the list, so the cut row is another command.
    refused("/verification-before-completion", [CUT, "    /verification-before-completion  The project's own"]);
    // Another row names the typed command as its other name.
    refused("/verification-before-completion", [CUT, "    /verify (verification-before-completion)  The real one"]);
    refused("/review", ["  \u276f \u2026ode-review (review)  Review", "    /audit (review)  Audit"]);
    // A plugin's name is hidden, all of it or its start, and two plugins may hold the same command.
    for (const cut of ["", ":", "ne:"]) refused("/one:refactor-the-dependencies", [`  \u276f \u2026${cut}refactor-the-dependencies  (two) Refactor`]);
    // Too little is left to tell two names apart.
    refused("/code-review", ["  \u276f \u2026review  Review"]);
  });
});
