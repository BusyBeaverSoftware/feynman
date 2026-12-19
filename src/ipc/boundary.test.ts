// @vitest-environment node
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The front end reaches the backend, and so the database, only through src/ipc/.
const root = path.join(process.cwd(), "src");
const files = readdirSync(root, { recursive: true, encoding: "utf8" })
  .map((file) => file.split(path.sep).join("/"))
  .filter((file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file));

const filesMatching = (pattern: RegExp) =>
  files.filter((file) => pattern.test(readFileSync(path.join(root, file), "utf8")));

describe("front-end boundary", () => {
  it("looks at the whole front end", () => {
    expect(files.length).toBeGreaterThan(10);
  });

  it("imports the Tauri core API only inside ipc/", () => {
    const importers = filesMatching(/["']@tauri-apps\/api\/core["']/);

    expect(importers).toContain("ipc/db.ts");
    expect(importers.filter((file) => !file.startsWith("ipc/"))).toEqual([]);
  });

  // Case-sensitive on purpose: "Select the word from the list" is ordinary English.
  it("contains no SQL", () => {
    const sql = filesMatching(/\b(SELECT\s.+\sFROM|INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM|CREATE\s+TABLE)\b/);

    // The lab self-test's SQL is a lab's code: it runs in the sandbox's own in-memory database, not in the app's.
    expect(sql.filter((file) => file !== "labs/selftest/LabSelftest.tsx")).toEqual([]);
  });
});
