// @vitest-environment node
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const SCRIPT = "scripts/fetch-piper.sh";

let repo: string;

// A stand-in `curl` that logs the call and writes junk, so no test reaches the network.
function run(): string {
  const env = { ...process.env, PATH: `${join(repo, "bin")}:${process.env.PATH ?? ""}` };
  return execFileSync("bash", [SCRIPT], { cwd: repo, env, encoding: "utf8", stdio: "pipe" });
}

function pin(name: string): string {
  const match = new RegExp(`^${name}="([0-9a-f]{64})"$`, "m").exec(readFileSync(join(repo, SCRIPT), "utf8"));
  if (!match?.[1]) throw new Error(`no ${name} in the script`);
  return match[1];
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "feynman-piper-"));
  mkdirSync(join(repo, "scripts"));
  copyFileSync(join(import.meta.dirname, "..", SCRIPT), join(repo, SCRIPT));
  mkdirSync(join(repo, "bin"));
  const curl = join(repo, "bin", "curl");
  writeFileSync(
    curl,
    `#!/usr/bin/env bash
echo "$*" >>"${join(repo, "curl.log")}"
while [[ $# -gt 0 ]]; do
  if [[ $1 == --output ]]; then echo junk >"$2"; fi
  shift
done
`,
  );
  chmodSync(curl, 0o755);
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("fetch-piper.sh", () => {
  it("fails on a sha256 mismatch and installs nothing", () => {
    expect(run).toThrow(/sha256 mismatch/);

    expect(readdirSync(join(repo, "src-tauri/binaries"))).toEqual([]);
  });

  it("does nothing when the pinned files are already there", () => {
    const target = join(repo, "src-tauri/binaries/piper");
    mkdirSync(target, { recursive: true });
    writeFileSync(join(target, ".pinned"), `${pin("ARCHIVE_SHA256")} ${pin("LICENCE_SHA256")}\n`);

    expect(run()).toMatch(/up to date/);

    expect(existsSync(join(repo, "curl.log"))).toBe(false);
  });
});
