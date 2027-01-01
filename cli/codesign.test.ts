import { describe, expect, test } from "bun:test";

import { hostFor } from "../bridge/host.ts";
import { CODESIGN_IDENTIFIER, CODESIGN_IDENTITY_ENV, CODESIGN_TIMEOUT_MS, macAppStaging, signLocalBuild } from "./codesign.ts";
import { fakeExec, fakeFiles } from "./fakes.ts";

const ROOT = "/opt/collie";
const BIN = `${ROOT}/bin/collie.new`;
const APP = macAppStaging(ROOT);
const ID = "0123456789ABCDEF0123456789ABCDEF01234567";

function run(env: Record<string, string>, platform: "darwin" | "linux", scripted: Parameters<typeof fakeExec>[0] = {}) {
  const exec = fakeExec(scripted);
  const files = fakeFiles({ [BIN]: "", [`${APP}/Contents/left-over`]: "" });
  const warnings: string[] = [];
  const outcome = signLocalBuild(ROOT, BIN, { env, host: hostFor(platform), exec, files, warn: (line) => warnings.push(line) });
  return { outcome, calls: exec.calls, timeouts: exec.timeouts, files, warnings };
}

describe("signLocalBuild: a local macOS build keeps one identity across updates", () => {
  test("unset: nothing runs and nothing is said", () => {
    const r = run({}, "darwin");
    expect(r.outcome).toBe("unset");
    expect(r.calls).toEqual([]);
    expect(r.warnings).toEqual([]);
  });

  test("a blank value reads as unset", () => {
    expect(run({ [CODESIGN_IDENTITY_ENV]: "   " }, "darwin").calls).toEqual([]);
  });

  test("set on macOS: the binary is signed, then copied into an app that is signed too, each bounded", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "darwin");
    expect(r.outcome).toBe("signed");
    const sign = `codesign --force --sign ${ID} --identifier ${CODESIGN_IDENTIFIER}`;
    expect(r.calls).toEqual([`${sign} ${BIN}`, `cp -c ${BIN} ${APP}/Contents/MacOS/collie`, `${sign} ${APP}`]);
    expect(r.timeouts.map((t) => t.ms)).toEqual([CODESIGN_TIMEOUT_MS, CODESIGN_TIMEOUT_MS, CODESIGN_TIMEOUT_MS]);
    expect(r.warnings).toEqual([]);
  });

  test("the app carries the bundle id macOS keeps folder access under, and nothing of an earlier try", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "darwin");
    const info = r.files.read(`${APP}/Contents/Info.plist`) ?? "";
    expect(info).toContain(`<key>CFBundleIdentifier</key>\n    <string>${CODESIGN_IDENTIFIER}</string>`);
    expect(info).toContain("<key>CFBundleExecutable</key>\n    <string>collie</string>");
    expect(r.files.exists(`${APP}/Contents/left-over`)).toBe(false);
  });

  test("the app cannot be signed: the build goes on and says why", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "darwin", {
      answers: [["codesign", { perCall: (n) => (n === 1 ? {} : { code: 1, stderr: "errSecInternalComponent" }) }]],
    });
    expect(r.outcome).toBe("failed");
    expect(r.warnings.join("\n")).toContain("errSecInternalComponent");
  });

  test("the app's folder cannot be written: the build goes on and says why", () => {
    const files = fakeFiles({ [BIN]: "" });
    files.write = () => {
      throw new Error("EACCES: permission denied");
    };
    const warnings: string[] = [];
    const outcome = signLocalBuild(ROOT, BIN, {
      env: { [CODESIGN_IDENTITY_ENV]: ID },
      host: hostFor("darwin"),
      exec: fakeExec({}),
      files,
      warn: (line) => warnings.push(line),
    });
    expect(outcome).toBe("failed");
    expect(warnings.join("\n")).toContain("EACCES");
  });

  test("set off macOS: skipped, and the reason is said", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "linux");
    expect(r.outcome).toBe("not-macos");
    expect(r.calls).toEqual([]);
    expect(r.warnings.join("\n")).toContain("not macOS");
  });

  test("codesign refuses: the build goes on and says what may happen", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "darwin", {
      answers: [["codesign", { code: 1, stderr: "error: The specified item could not be found in the keychain.\n" }]],
    });
    expect(r.outcome).toBe("failed");
    expect(r.warnings.join("\n")).toContain("could not be found in the keychain");
    expect(r.warnings.join("\n")).toContain("ask again for folder access");
  });

  test("codesign past its bound: a waiting keychain prompt is named", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "darwin", { answers: [["codesign", { code: 124 }]] });
    expect(r.outcome).toBe("failed");
    expect(r.warnings.join("\n")).toContain("keychain");
  });

  test("codesign missing: failed, with the reason", () => {
    const r = run({ [CODESIGN_IDENTITY_ENV]: ID }, "darwin", { absent: ["codesign"] });
    expect(r.outcome).toBe("failed");
    expect(r.warnings.join("\n")).toContain("codesign not found");
  });
});
