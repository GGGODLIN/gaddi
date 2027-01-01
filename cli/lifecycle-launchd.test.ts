import { describe, expect, test } from "bun:test";
import { join } from "node:path";

import { hostFor } from "../bridge/host.ts";
import { CONFIG, HOME, ROOT, type Scripted } from "./fakes.ts";
import { EXIT } from "./io.ts";
import { BINARY, type Harness, harness, type HarnessOptions } from "./lifecycle.rig.ts";
import { cmdStart } from "./lifecycle.ts";

// Beside lifecycle.test.ts, which is at its size ceiling.
describe("start, on launchd: a slow old bridge, and the signed app", () => {
  const JOB = "launchctl print gui/501/herdr.collie";
  const NO_SYSTEMD: NonNullable<Scripted["answers"]>[number] = ["systemctl --user show-environment", { code: 1 }];
  const RUNNING: NonNullable<Scripted["answers"]>[number] = [JOB, { stdout: "\tstate = running\n\tpid = 4242\n" }];
  const darwin = (over: HarnessOptions = {}): Harness =>
    harness({ ...over, host: hostFor("darwin"), answers: [NO_SYSTEMD, ...(over.answers ?? []), RUNNING] });

  test("waits out an old bridge that is slow to exit, instead of leaving launchd", async () => {
    // A bridge that does not answer SIGTERM lives until launchd's own 5 s SIGKILL, and until then every
    // bootstrap fails with EIO while `print` still shows the job (macOS 27, 2027-01-01).
    let old = 5;
    let loaded = false;
    let slept = 0;
    const h = darwin({
      answers: [
        [
          "launchctl bootstrap",
          {
            perCall: () => {
              if (old > 0) return { code: 5, stderr: "Bootstrap failed: 5: Input/output error" };
              loaded = true;
              return {};
            },
          },
        ],
        [
          JOB,
          {
            perCall: () => {
              if (old > 0) return { stdout: "\tstate = SIGTERMed\n\tpid = 77\n" };
              return loaded ? { stdout: "\tstate = running\n\tpid = 4242\n" } : { code: 113 };
            },
          },
        ],
      ],
    });
    h.deps.sleep = (ms) => {
      old -= 1;
      slept += ms;
      return Promise.resolve();
    };
    expect(await cmdStart(h.deps)).toBe(EXIT.OK);
    expect(slept).toBe(5_000);
    expect(h.io.stdout).toContain("bridge started (launchd: herdr.collie)");
    expect(h.io.stderr.join("\n")).not.toContain("unsupervised");
    expect(h.files.exists(`${CONFIG}/collie.pid`)).toBe(false);
  });

  test("an old job that never goes away is waited for only so long", async () => {
    let slept = 0;
    const h = darwin({
      answers: [
        ["launchctl bootstrap", { code: 5, stderr: "Bootstrap failed: 5" }],
        [JOB, { stdout: "\tstate = SIGTERMed\n" }],
      ],
    });
    h.deps.sleep = (ms) => {
      slept += ms;
      return Promise.resolve();
    };
    expect(await cmdStart(h.deps)).toBe(EXIT.OK);
    expect(slept).toBeLessThanOrEqual(20_000);
    expect(h.io.stdout.join("\n")).toContain("unsupervised)");
  });

  test("the agent starts the signed app's executable when a build made one, and keeps the argv", async () => {
    const app = `${ROOT}/bin/Collie.app/Contents/MacOS/collie`;
    // `web/dist` is there, or `start` would build first, and a build that signs nothing leaves a stand-in.
    const info = `${ROOT}/bin/Collie.app/Contents/Info.plist`;
    const h = darwin({ files: { [app]: "", [info]: "", [`${ROOT}/web/dist/index.html`]: "<!doctype html>" } });
    expect(await cmdStart(h.deps)).toBe(EXIT.OK);
    const plist = h.files.read(join(HOME, "Library", "LaunchAgents", "herdr.collie.plist")) ?? "";
    expect(plist).toContain(`<key>Program</key>\n    <string>${app}</string>`);
    // The argv stays `bin/collie`, which every reader of a process list or of this file matches.
    expect(plist).toContain(`<key>ProgramArguments</key>\n    <array>\n        <string>${BINARY}</string>`);
  });

  test("without a signed app the agent names no Program, also beside the stand-in", async () => {
    const standIn = `${ROOT}/bin/Collie.app/Contents/MacOS/collie`;
    const h = darwin({ files: { [standIn]: "", [`${ROOT}/web/dist/index.html`]: "<!doctype html>" } });
    expect(await cmdStart(h.deps)).toBe(EXIT.OK);
    expect(h.files.read(join(HOME, "Library", "LaunchAgents", "herdr.collie.plist"))).not.toContain("<key>Program</key>");
  });
});
