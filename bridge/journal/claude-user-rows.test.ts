import { describe, expect, test } from "bun:test";

import type { JsonObject, JsonValue } from "../json.ts";
import { classifyUserText, createClaudeReducer, parseClaudeTranscript } from "./claude.ts";

// `user` rows Claude Code 2.1.358 wrote in a session of its own (2026-12-29, an empty config folder, made-up
// words): the row shapes are the program's, only the ids are shortened. Each case names what the phone drew.

const user = (content: JsonValue, extra: JsonObject = {}): JsonObject => ({
  type: "user",
  uuid: "u1",
  parentUuid: null,
  isSidechain: false,
  timestamp: "2026-12-29T08:00:58.575Z",
  message: { role: "user", content },
  ...extra,
});

const read = (...rows: JsonObject[]) =>
  parseClaudeTranscript(rows.map((row) => JSON.stringify(row)).join("\n")).map((e) => ({ role: e.role, parts: e.parts }));

const SKILL = "<command-message>greet</command-message>\n<command-name>/greet</command-name>\n<command-args>Bob</command-args>";

describe("a skill or a command file, which Claude Code records with its message tag first", () => {
  test("reads as the line the person typed, not as three tags", () => {
    expect(read(user(SKILL, { origin: { kind: "human" } }))).toEqual([{ role: "user", parts: [{ kind: "text", text: "/greet Bob" }] }]);
  });

  test("with no arguments it is the bare command", () => {
    expect(classifyUserText("<command-message>tidy</command-message>\n<command-name>/tidy</command-name>")).toEqual({ role: "user", text: "/tidy" });
  });

  test("a message tag with no command name beside it stays what the person wrote", () => {
    const text = "<command-message>is a tag I am asking about";
    expect(classifyUserText(text)).toEqual({ role: "user", text });
  });

  test("a queued one leaves the queue when it is delivered in this shape", () => {
    const reducer = createClaudeReducer();
    reducer.push(JSON.stringify({ type: "queue-operation", operation: "enqueue", timestamp: "2026-12-29T08:00:50.000Z", content: "/greet Bob" }));
    expect(reducer.queued?.()).toEqual(["/greet Bob"]);
    reducer.push(JSON.stringify(user(SKILL)));
    expect(reducer.queued?.()).toEqual([]);
  });
});
