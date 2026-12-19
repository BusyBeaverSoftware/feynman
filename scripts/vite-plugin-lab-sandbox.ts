// Builds the lab sandbox's srcdoc, with the inline script's CSP hash, and serves it as `virtual:lab-sandbox`. The debug
// self-test's forge probe is built the same way, from its own script, and served as `virtual:lab-sandbox-selftest`.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const SANDBOX_DIR = path.join(import.meta.dirname, "../src/labs/sandbox");
const VIRTUAL_ID = "virtual:lab-sandbox";
const RESOLVED_ID = `\0${VIRTUAL_ID}`;
const SELFTEST_ID = "virtual:lab-sandbox-selftest";
const RESOLVED_SELFTEST_ID = `\0${SELFTEST_ID}`;

/** The forge probe's whole script. A separate module, so only the self-test page's chunk carries the probe. */
export const FORGE_PROBE_SCRIPT = "forge-probe.boot.js";

/** The files that make up the sandbox's inline script, in order. */
export const SANDBOX_SCRIPTS = [
  "javascript-worker.js",
  "python-worker.js",
  "simulation-worker.js",
  "sql-worker.js",
  "boot.js",
];

const sandboxFile = (name: string) => path.join(SANDBOX_DIR, name);
const readSandboxFile = (name: string) => readFileSync(sandboxFile(name), "utf8");

export function readSandboxScript(): string {
  return SANDBOX_SCRIPTS.map(readSandboxFile).join("\n");
}

/** Fills lab.html's `%CSP%` and `%BOOT%`. The hash covers the exact bytes of `boot`. */
export function buildSandboxSrcdoc(template: string, boot: string): string {
  if (/<\/script/i.test(boot)) throw new Error("the lab boot script must not contain </script");
  const hash = `'sha256-${createHash("sha256").update(boot, "utf8").digest("base64")}'`;
  const csp = `default-src 'none'; script-src ${hash} 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'`;
  // Replacer functions, so that `$` sequences in the boot script are not expanded.
  const srcdoc = template.replace("%CSP%", () => csp).replace("%BOOT%", () => boot);
  const left = /%[A-Z_]+%/.exec(srcdoc);
  if (left) throw new Error(`unfilled placeholder in the lab sandbox document: ${left[0]}`);
  return srcdoc;
}

export function labSandbox(): Plugin {
  return {
    name: "lab-sandbox",
    resolveId: (id) => (id === VIRTUAL_ID ? RESOLVED_ID : id === SELFTEST_ID ? RESOLVED_SELFTEST_ID : undefined),
    load(id) {
      if (id === RESOLVED_ID) {
        for (const name of ["lab.html", ...SANDBOX_SCRIPTS]) this.addWatchFile(sandboxFile(name));
        const srcdoc = buildSandboxSrcdoc(readSandboxFile("lab.html"), readSandboxScript());
        return `export const labSrcdoc = ${JSON.stringify(srcdoc)};\n`;
      }
      if (id === RESOLVED_SELFTEST_ID) {
        for (const name of ["lab.html", FORGE_PROBE_SCRIPT]) this.addWatchFile(sandboxFile(name));
        const srcdoc = buildSandboxSrcdoc(readSandboxFile("lab.html"), readSandboxFile(FORGE_PROBE_SCRIPT));
        return `export const forgeProbeSrcdoc = ${JSON.stringify(srcdoc)};\n`;
      }
      return undefined;
    },
  };
}
