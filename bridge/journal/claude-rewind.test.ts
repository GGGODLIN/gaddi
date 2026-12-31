import { expect, test } from "bun:test";
import { journalFacts } from "../description/resolve.ts";
import type { JsonObject, JsonValue } from "../json.ts";
import { createClaudeReducer, parseClaudeTranscript } from "./claude.ts";
import { PENDING_MAX } from "./reduce.ts";
import { pageEntries } from "./store.ts";

// Row shapes from the Claude Code 2.1.358 rewind capture and the 2.1.346 Stop/re-send repro.
const stamp = "2026-12-29T06:56:53.660Z";
const row = (type: string, uuid: string, parentUuid: string | null, extra: JsonObject = {}): JsonObject =>
  ({ type, uuid, parentUuid, isSidechain: false, timestamp: stamp, ...extra });
const user = (uuid: string, parent: string | null, content: JsonValue = uuid, extra: JsonObject = {}): JsonObject =>
  row("user", uuid, parent, { message: { role: "user", content }, promptSource: "typed", ...extra });
const text = (value: string): JsonObject => ({ type: "text", text: value });
const assistant = (uuid: string, parent: string, content: JsonObject = text(uuid)): JsonObject =>
  row("assistant", uuid, parent, { message: { role: "assistant", content: [content] } });
const system = (uuid: string, parent: string | null, subtype = "turn_duration", extra: JsonObject = {}): JsonObject =>
  row("system", uuid, parent, { subtype, ...extra });
const attachment = (uuid: string, parent: string, payload: JsonObject = { type: "prompt_snapshot" }): JsonObject =>
  row("attachment", uuid, parent, { attachment: payload });
const call = (id: string): JsonObject => ({ type: "tool_use", id, name: "Bash", input: { command: `echo ${id}` } });
const result = (uuid: string, parent: string, id: string): JsonObject =>
  user(uuid, parent, [{ type: "tool_result", tool_use_id: id, content: `output ${id}` }], { promptSource: undefined });
const parse = (rows: JsonObject[], includeSidechains = false) =>
  parseClaudeTranscript(rows.map((r) => JSON.stringify(r)).join("\n"), { includeSidechains });
const shown = (rows: JsonObject[], includeSidechains = false) =>
  parse(rows, includeSidechains).filter((entry) => entry.abandoned !== true).map((entry) => entry.uuid);

const start = [user("first", null), assistant("reply", "first"), system("anchor", "reply")];
const old = [...start, user("old", "anchor"), attachment("snapshot", "old"), assistant("old-reply", "snapshot")];

test("flags rewound questions and replies in place and keeps their History cursors", () => {
  const rows = [
    ...old, user("queued", "old-reply", "another request", { promptSource: "queued" }), assistant("queued-reply", "queued"),
    user("third", "queued-reply"), assistant("third-reply", "third"),
    user("replacement", "anchor"), assistant("new-reply", "replacement"),
  ];
  const entries = parse(rows);
  expect(entries.filter((entry) => entry.abandoned === true).map((entry) => entry.uuid))
    .toEqual(["old", "old-reply", "queued", "queued-reply", "third", "third-reply"]);
  expect(shown(rows)).toEqual(["first", "reply", "replacement", "new-reply"]);
  expect(pageEntries(entries, { before: "old-reply", limit: 2 }).window.map((entry) => entry.uuid)).toEqual(["reply", "old"]);
});

test("keeps both parallel tool calls and results when a prompt follows just one branch", () => {
  const rows = [
    ...start, assistant("left-call", "anchor", call("left")), assistant("right-call", "anchor", call("right")),
    result("left-result", "left-call", "left"), result("right-result", "right-call", "right"),
    assistant("after-tools", "right-result"), user("follow-up", "after-tools"),
  ];
  expect(shown(rows)).toEqual(["first", "reply", "left-call", "right-call", "after-tools", "follow-up"]);
  expect(parse(rows).flatMap((entry) => entry.parts.flatMap((part) => part.kind === "tool" ? [part.result?.text] : [])))
    .toEqual(["output left", "output right"]);
});

test("keeps pre-compact history and still handles a later rewind within the new segment", () => {
  const rows = [
    ...old, system("compact", null, "compact_boundary", { logicalParentUuid: "old-reply", isMeta: true }),
    user("summary", "compact", "Summary of earlier work", { promptSource: undefined, isCompactSummary: true }),
    user("after-compact", "summary"), assistant("new-answer", "after-compact"), user("replace-after-compact", "summary"),
  ];
  expect(shown(rows)).toEqual(["first", "reply", "old", "old-reply", "summary", "replace-after-compact"]);
  expect(shown([...rows, user("stale-anchor", "anchor")]))
    .toEqual(["first", "reply", "old", "old-reply", "summary", "replace-after-compact", "stale-anchor"]);
});

test("does not infer a rewind from a missing parent in a clipped tail", () => {
  const rows = old.slice(start.length);
  expect(shown([...rows, user("replacement", "anchor")])).toEqual(["old", "old-reply", "replacement"]);
  expect(shown([...old, user("replacement", "anchor")])).toEqual(["first", "reply", "replacement"]);
});

test("keeps older turns when their ancestor has aged out of the link window", () => {
  const fillers = Array.from({ length: PENDING_MAX }, (_, i) =>
    attachment(`filler-${i}`, i === 0 ? "old-reply" : `filler-${i - 1}`));
  expect(shown([...old, ...fillers, user("replacement", "anchor")]))
    .toEqual(["first", "reply", "old", "old-reply", "replacement"]);
});

test("keeps both paths when a later typed prompt has separate ancestry", () => {
  const rows = [...old, user("parallel", "first"), assistant("parallel-reply", "parallel"), user("replacement", "anchor")];
  expect(shown(rows)).toEqual(["first", "reply", "old", "old-reply", "parallel", "parallel-reply", "replacement"]);
});

test.each([
  ["sidechain", user("extra", "anchor", "other pane", { isSidechain: true }), ["extra"]],
  ["system", system("extra", "anchor", "local_command", { content: "<command-name>/model</command-name>" }), ["extra"]],
  ["attachment", attachment("extra", "anchor"), []],
  ["task-notification", user("extra", "anchor", "<task-notification><summary>Done</summary></task-notification>", { promptSource: undefined }), ["extra"]],
  ["queued prompt", user("extra", "anchor", "queued text", { promptSource: "queued" }), ["extra"]],
  ["absorbed prompt", attachment("extra", "anchor", { type: "queued_command", origin: { kind: "human" }, prompt: "send now" }), ["extra"]],
  ["meta prompt", user("extra", "anchor", "injected prompt", { isMeta: true, promptSource: "system" }), ["extra"]],
  ["tool result", result("extra", "anchor", "orphan"), ["extra"]],
  ["untyped prompt source", user("extra", "anchor", "source omitted", { promptSource: undefined }), ["extra"]],
] as const)("does not treat %s as a rewind trigger", (_kind, extra, drawn) => {
  expect(shown([...old, extra, system("note-one", "anchor"), system("note-two", "anchor")], true))
    .toEqual(["first", "reply", "old", "old-reply", ...drawn]);
});

test("agrees with whole-file parsing at every prefix and reports Stop/re-send via changed", () => {
  const rows = [
    ...start, user("typo", "anchor"), attachment("before-stop", "typo"),
    user("stopped", "before-stop", [text("[Request interrupted by user]")], { promptSource: undefined }),
    user("corrected", "anchor"), assistant("new-reply", "corrected"),
  ];
  const reducer = createClaudeReducer();
  const live = [];
  for (const [i, item] of rows.entries()) {
    const delta = reducer.push(JSON.stringify(item));
    if (item.uuid === "corrected") {
      expect(delta.changed).toEqual(["typo", "stopped"]);
      expect(delta.added.map((entry) => entry.uuid)).toEqual(["corrected"]);
    }
    live.push(...delta.added);
    expect(live).toEqual(parse(rows.slice(0, i + 1)));
  }
  expect(shown(rows)).toEqual(["first", "reply", "corrected", "new-reply"]);
});

test("takes back a subagent's report that was delivered on the discarded branch", () => {
  const command = (origin: JsonObject, prompt: string): JsonObject => ({ type: "queued_command", commandMode: "task-notification", origin, prompt });
  const rows = [
    ...old,
    attachment("report", "old-reply", command({ kind: "task-notification" }, "<task-notification><task-id>a0123456789abcdef</task-id><summary>Done</summary><result>All good</result></task-notification>")),
    attachment("handback", "report", command({ kind: "peer", from: "a1", handback: true, handbackReportText: "All good" }, "A subagent sent: All good")),
    assistant("after-report", "handback"),
  ];
  expect(shown(rows)).toEqual(["first", "reply", "old", "old-reply", "report", "handback", "after-report"]);
  expect(shown([...rows, user("replacement", "anchor")])).toEqual(["first", "reply", "replacement"]);
});

test("can rewind twice without reviving the first discarded branch", () => {
  const rows = [...old, user("second", "anchor"), assistant("second-reply", "second"), user("third", "anchor")];
  expect(shown(rows)).toEqual(["first", "reply", "third"]);
});

test("does not guess that a null parent means rewind rather than continuation", () => {
  expect(shown([...old, user("new-root", null), assistant("root-reply", "new-root"), user("stale-anchor", "anchor")]))
    .toEqual(["first", "reply", "old", "old-reply", "new-root", "root-reply", "stale-anchor"]);
});

test("restores a previously hidden branch when a typed prompt rejoins it", () => {
  const rows = [...old, user("replacement", "anchor"), user("back-to-old", "old-reply")];
  expect(shown(rows.slice(0, -1))).toEqual(["first", "reply", "replacement"]);
  expect(shown(rows)).toEqual(["first", "reply", "old", "old-reply", "replacement", "back-to-old"]);
});

test("restores it too when the prompt rejoins through a row written after the branch was hidden", () => {
  const rows = [...old, user("replacement", "anchor"), assistant("late", "old-reply"), user("back-to-old", "late")];
  expect(shown(rows)).toEqual(["first", "reply", "old", "old-reply", "replacement", "late", "back-to-old"]);
});

test("does not turn a discarded tool into the pane description's pending tool", () => {
  const rows = [...old, assistant("pending-call", "old-reply", call("discarded")), user("replacement", "anchor")];
  expect(journalFacts(parse(rows.slice(0, -1))).pendingTool).toEqual({ name: "Bash", summary: "echo discarded" });
  expect(journalFacts(parse(rows))).toEqual({ prompt: { text: "replacement", at: Date.parse(stamp) } });
});
