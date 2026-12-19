// @vitest-environment node
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { labSrcdoc } from "virtual:lab-sandbox";
import { forgeProbeSrcdoc } from "virtual:lab-sandbox-selftest";
import { buildSandboxSrcdoc, FORGE_PROBE_SCRIPT, readSandboxScript, SANDBOX_SCRIPTS } from "./vite-plugin-lab-sandbox";

const read = (name: string) => readFileSync(path.join(process.cwd(), "src/labs/sandbox", name), "utf8");
const template = read("lab.html");
const boot = readSandboxScript();

const sha256 = (text: string) => createHash("sha256").update(text, "utf8").digest("base64");
const cspOf = (srcdoc: string) => /http-equiv="Content-Security-Policy" content="([^"]*)"/.exec(srcdoc)?.[1];

describe("buildSandboxSrcdoc", () => {
  it("hashes the boot script into the CSP (known vector)", () => {
    // base64(sha256("abc")), from FIPS 180-2's example digest.
    expect(buildSandboxSrcdoc("%CSP%|%BOOT%", "abc")).toContain(
      "'sha256-ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0='",
    );
  });

  it("produces the spec's CSP with the hash of the inline script", () => {
    const srcdoc = buildSandboxSrcdoc(template, boot);
    expect(cspOf(srcdoc)).toBe(
      `default-src 'none'; script-src 'sha256-${sha256(boot)}' 'unsafe-eval' blob:; worker-src blob:; connect-src 'none'`,
    );
  });

  it("inlines exactly the hashed bytes as the only script", () => {
    const srcdoc = buildSandboxSrcdoc(template, boot);
    const scripts = Array.from(srcdoc.matchAll(/<script>([\s\S]*?)<\/script>/g), (match) => match[1]);
    expect(scripts).toEqual([boot]);
  });

  it("keeps `$` sequences in the boot script as they are", () => {
    expect(buildSandboxSrcdoc("%BOOT%", "'$& $$'")).toBe("'$& $$'");
  });

  it.each(["x = '</script>';", "x = '</SCRIPT ';"])("throws on a boot script containing %s", (text) => {
    expect(() => buildSandboxSrcdoc(template, text)).toThrow("</script");
  });

  it("throws when a placeholder is left", () => {
    expect(() => buildSandboxSrcdoc(`${template}%OTHER%`, boot)).toThrow("%OTHER%");
  });
});

describe("the sandbox sources", () => {
  it("use LF line endings", () => {
    expect(template + boot).not.toContain("\r");
  });

  it("are joined in order, with boot.js last, into the inline script", () => {
    const names = ["javascript-worker.js", "python-worker.js", "simulation-worker.js", "sql-worker.js", "boot.js"];
    expect(SANDBOX_SCRIPTS).toEqual(names);
    expect(boot).toBe(names.map(read).join("\n"));
  });

  it("are what `virtual:lab-sandbox` serves", () => {
    expect(labSrcdoc).toBe(buildSandboxSrcdoc(template, boot));
  });
});

describe("the forge probe's srcdoc (`virtual:lab-sandbox-selftest`)", () => {
  const probe = read(FORGE_PROBE_SCRIPT);

  it("is lab.html with forge-probe.boot.js as its only script", () => {
    expect(forgeProbeSrcdoc).toBe(buildSandboxSrcdoc(template, probe));
    const scripts = Array.from(forgeProbeSrcdoc.matchAll(/<script>([\s\S]*?)<\/script>/g), (match) => match[1]);
    expect(scripts).toEqual([probe]);
  });

  it("carries the hash of forge-probe.boot.js in its CSP, not the hash of the sandbox script", () => {
    const csp = cspOf(forgeProbeSrcdoc);
    expect(csp).toContain(`'sha256-${sha256(probe)}'`);
    expect(csp).not.toContain(sha256(boot));
    expect(cspOf(labSrcdoc)).not.toContain(sha256(probe));
  });

  it("has the same CSP as the sandbox apart from the hash", () => {
    const withoutHash = (srcdoc: string) => cspOf(srcdoc)?.replace(/'sha256-[^']*'/, "HASH");
    expect(withoutHash(forgeProbeSrcdoc)).toBe(withoutHash(labSrcdoc));
  });

  it("uses LF line endings", () => {
    expect(probe).not.toContain("\r");
  });
});
