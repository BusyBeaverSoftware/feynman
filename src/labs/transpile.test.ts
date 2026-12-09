// @vitest-environment node
import { describe, expect, it } from "vitest";
import { transpileTypeScript } from "./transpile";

describe("transpileTypeScript", () => {
  it("strips types from every file and test, leaving the rest as it is", async () => {
    const result = await transpileTypeScript({ "a.ts": "const n: number = 2;", "b.ts": "let s = n?.toString();" }, [
      { testId: "x", kind: "assert", code: "const m = n as number;" },
      { testId: "y", kind: "stdout", expectedStdout: "1" },
    ]);
    expect(result).toEqual({
      ok: true,
      files: { "a.ts": "const n = 2;", "b.ts": "let s = n?.toString();" },
      tests: [
        { testId: "x", kind: "assert", code: "const m = n ;" },
        { testId: "y", kind: "stdout", expectedStdout: "1" },
      ],
    });
  });

  it("names the file that does not parse", async () => {
    const result = await transpileTypeScript({ "a.ts": "const a = 1;", "b.ts": "const = ;" });
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^b\.ts: .*Unexpected token/) as string });
  });

  it("names the test whose code does not parse", async () => {
    const result = await transpileTypeScript({ "a.ts": "" }, [{ testId: "x", kind: "assert", code: "const = ;" }]);
    expect(result).toEqual({ ok: false, error: expect.stringMatching(/^test x: /) as string });
  });
});
