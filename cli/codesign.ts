// Fork-only (FORK.md "A local macOS build signs Collie with the operator's identity, as an app").
//
// macOS privacy (TCC) asks once per program for a folder such as Desktop, and until someone answers,
// the bridge's file reads wait on that prompt: pages hang while /api/health still answers (fork
// 2.17.4, 2026-11-28: 25 minutes; fork 2.20.5, 2027-01-01). Which program it is, TCC decides from the
// file that runs. A bare executable is known by its full PATH, whatever its code identifier says, and
// every staged update has a new path (`versions/<v>/bin/collie`). An executable inside an .app is
// known by the bundle id, wherever the .app is. So a signed build also makes `bin/Collie.app`, the
// same binary in the smallest possible app, and the LaunchAgent executes that one.

import { type Host, macAppBundle } from "../bridge/host.ts";
import type { Environment } from "./context.ts";
import type { Exec, Files } from "./sys.ts";

/** The `.env` name holding the signing identity: a certificate's SHA-1 or its full name. */
export const CODESIGN_IDENTITY_ENV = "COLLIE_CODESIGN_IDENTITY";

/** One identifier for every build, so TCC's designated requirement does not move between versions. */
export const CODESIGN_IDENTIFIER = "com.gggodlin.gaddi.collie";

/** A keychain prompt nobody answers must not hold the update's build stage. */
export const CODESIGN_TIMEOUT_MS = 60_000;

export type SignOutcome = "unset" | "not-macos" | "signed" | "failed";

interface SignDeps {
  readonly env: Environment;
  readonly host: Host;
  readonly exec: Pick<Exec, "capture">;
  readonly files: Pick<Files, "mkdirp" | "removeTree" | "write">;
  readonly warn: (line: string) => void;
}

/** Where a build assembles the app before the swap. */
export const macAppStaging = (root: string): string => `${macAppBundle(root)}.new`;

// LSUIElement: a background service, so no Dock icon.
const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleIdentifier</key>
    <string>${CODESIGN_IDENTIFIER}</string>
    <key>CFBundleName</key>
    <string>Collie</string>
    <key>CFBundleExecutable</key>
    <string>collie</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
    <key>LSUIElement</key>
    <true/>
</dict>
</plist>
`;

/**
 * Sign the freshly compiled binary at `binary`, and make the signed app in {@link macAppStaging},
 * when the operator named an identity. A failure never fails the build: there is no signed app then,
 * `start` has the LaunchAgent run `bin/collie` as before, and the line says why.
 */
export function signLocalBuild(root: string, binary: string, deps: SignDeps): SignOutcome {
  const identity = deps.env[CODESIGN_IDENTITY_ENV]?.trim() ?? "";
  if (identity === "") return "unset";
  if (deps.host.platform !== "darwin") {
    deps.warn(`warn: ${CODESIGN_IDENTITY_ENV} is set, but this is not macOS — the binary is not re-signed`);
    return "not-macos";
  }
  const staging = macAppStaging(root);
  const sign = (path: string): string | null =>
    failure(deps, "codesign", ["--force", "--sign", identity, "--identifier", CODESIGN_IDENTIFIER, path]);
  const assemble = (): string | null => {
    try {
      deps.files.removeTree(staging);
      deps.files.mkdirp(`${staging}/Contents/MacOS`);
      deps.files.write(`${staging}/Contents/Info.plist`, INFO_PLIST);
    } catch (err) {
      return String(err);
    }
    // `-c` is an APFS clone, so the second copy costs no time; `cp` copies where the volume cannot.
    return failure(deps, "cp", ["-c", binary, `${staging}/Contents/MacOS/collie`]);
  };
  const reason = sign(binary) ?? assemble() ?? sign(staging);
  if (reason === null) return "signed";
  deps.warn(`warn: could not sign Collie with ${CODESIGN_IDENTITY_ENV}: ${reason}`);
  deps.warn("      macOS may ask again for folder access after this update, and pages hang until it is answered");
  return "failed";
}

/** Run one tool, bounded, and say why it failed; null when it did not. */
function failure(deps: SignDeps, tool: string, args: string[]): string | null {
  const r = deps.exec.capture(tool, args, CODESIGN_TIMEOUT_MS);
  if (r.found && r.code === 0) return null;
  if (!r.found) return `${tool} not found`;
  if (r.code === 124) {
    return `${tool} did not finish in ${CODESIGN_TIMEOUT_MS / 1000} s (a keychain prompt may be waiting for an answer)`;
  }
  return (r.stderr.trim().split("\n")[0] ?? "") || `${tool} exited ${r.code}`;
}
