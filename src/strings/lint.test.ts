// @vitest-environment node
// No UI string literal in src/screens/ (ISSUE-011): the no-restricted-syntax rule in eslint.config.js,
// run with the project's own config against snippets that stand in for a screen.
import { ESLint } from "eslint";
import { beforeAll, describe, expect, it } from "vitest";

const eslint = new ESLint();

/** The UI-string errors ESLint reports for `code` as if it were src/screens/Home.tsx. */
async function uiStringErrors(code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: "src/screens/Home.tsx" });
  return (result?.messages ?? []).filter((message) => message.message.includes("src/strings/en.ts")).length;
}

const screen = (body: string) => `
import { en } from "../strings/en";
declare const flag: boolean;
declare const value: string;
export function Probe() {
  ${body}
}
`;

describe("the UI string lint rule", () => {
  // The first lint builds the type-checked program from cold, which under load can outlast a test's timeout.
  beforeAll(async () => {
    await uiStringErrors(screen("return null;"));
  }, 180_000);

  it.each([
    ["JSX text", `return <p>Hello</p>;`],
    ["a string child", `return <p>{"Hello"}</p>;`],
    ["a word in a ternary", `return <p>{flag ? "Set" : en.home.learn}</p>;`],
    ["a word after &&", `return <p>{flag && "Remove"}</p>;`],
    ["an aria-label", `return <nav aria-label="Main" />;`],
    ["a label property", `const field = { label: "Model" }; return <p>{field.label}</p>;`],
    ["prose in a variable", `const message = "Could not save"; return <p>{message}</p>;`],
    ["prose in a template", "const message = `Could not save ${value}`; return <p>{message}</p>;"],
  ])(
    "rejects %s",
    async (_name, body) => {
      expect(await uiStringErrors(screen(body))).toBeGreaterThan(0);
    },
    30_000,
  );

  it.each([
    ["strings from en.ts", `return <p>{en.home.learn} · {value}</p>;`],
    ["JSX whitespace and separators", `return <p>{value}{" "}·{" "}{value}</p>;`],
    ["code values", 'return <input type="radio" id={`depth-${value}`} checked={value === "dark"} />;'],
    ["a console diagnostic", 'console.error("touch failed", value); return null;'],
  ])(
    "allows %s",
    async (_name, body) => {
      expect(await uiStringErrors(screen(body))).toBe(0);
    },
    30_000,
  );

  it("leaves the screens themselves clean", async () => {
    const results = await eslint.lintFiles(["src/screens/*.tsx"]);
    const found = results.flatMap(({ filePath, messages }) =>
      messages
        .filter(({ message }) => message.includes("src/strings/en.ts"))
        .map(({ line }) => `${filePath}:${String(line)}`),
    );
    expect(found).toEqual([]);
  }, 60_000);
});
