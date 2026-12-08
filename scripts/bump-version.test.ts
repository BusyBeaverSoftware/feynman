// @vitest-environment node
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const VERSIONED = ["package.json", "package-lock.json", "src-tauri/tauri.conf.json"];
const SCRIPT = "scripts/bump-version.sh";

// Inherited GIT_* variables (set inside hooks) would point git at the real repository.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));

let repo: string;

function run(command: string, ...args: string[]): string {
  return execFileSync(command, args, { cwd: repo, env, encoding: "utf8", stdio: "pipe" }).trim();
}

function version(path: string): string {
  const json = JSON.parse(readFileSync(join(repo, path), "utf8")) as { version: string };
  return json.version;
}

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "feynman-bump-"));
  for (const path of [...VERSIONED, SCRIPT]) {
    mkdirSync(join(repo, dirname(path)), { recursive: true });
    copyFileSync(join(import.meta.dirname, "..", path), join(repo, path));
  }
  run("git", "init", "--quiet");
  // Local config, so both commits work whatever the machine's global git config says.
  run("git", "config", "user.name", "test");
  run("git", "config", "user.email", "test@example.invalid");
  run("git", "config", "commit.gpgsign", "false");
  run("git", "add", ".");
  run("git", "commit", "--quiet", "-m", "Initial");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

// `npm version` is slow to start.
describe("bump-version.sh", { timeout: 30_000 }, () => {
  it("bumps both files identically in one commit", () => {
    const [major, minor, patch] = version("package.json").split(".").map(Number);
    const expected = [major, minor, (patch ?? NaN) + 1].join(".");

    expect(run("bash", SCRIPT, "patch")).toBe(expected);

    for (const path of VERSIONED) expect(version(path)).toBe(expected);
    expect(run("git", "rev-list", "--count", "HEAD")).toBe("2");
    expect(run("git", "status", "--porcelain")).toBe("");
  });

  it.each([[[]], [["banana"]]])("rejects the arguments %j without committing", (args) => {
    expect(() => run("bash", SCRIPT, ...args)).toThrow(/usage:/);
    expect(run("git", "rev-list", "--count", "HEAD")).toBe("1");
    expect(run("git", "status", "--porcelain")).toBe("");
  });

  it("refuses to run on a dirty tree", () => {
    run("touch", "stray");

    expect(() => run("bash", SCRIPT, "patch")).toThrow(/commit or remove/);
    expect(run("git", "rev-list", "--count", "HEAD")).toBe("1");
  });
});
