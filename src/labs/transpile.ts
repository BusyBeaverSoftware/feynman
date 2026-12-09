// TypeScript labs are transpiled on the host, because the sandbox cannot load app assets (spec: Platform & Stack » Lab
// runtimes and sandboxing). sucrase only parses the code; nothing here runs it.
import type { LabTest } from "./protocol";

export type Transpiled = { ok: true; files: Record<string, string>; tests: LabTest[] } | { ok: false; error: string };

/** Turns every file and every test's `code` into JavaScript, or reports the first one that does not parse. */
export async function transpileTypeScript(files: Record<string, string>, tests: LabTest[] = []): Promise<Transpiled> {
  // Loaded on first use, to keep it out of the start-up bundle.
  const { transform } = await import("sucrase");
  let path = "";
  const toJavaScript = (name: string, source: string): string => {
    path = name;
    return transform(source, { transforms: ["typescript"], disableESTransforms: true, filePath: name }).code;
  };
  try {
    return {
      ok: true,
      files: Object.fromEntries(Object.entries(files).map(([name, source]) => [name, toJavaScript(name, source)])),
      tests: tests.map((test) =>
        test.code === undefined ? test : { ...test, code: toJavaScript(`test ${test.testId}`, test.code) },
      ),
    };
  } catch (thrown) {
    return { ok: false, error: `${path}: ${thrown instanceof Error ? thrown.message : String(thrown)}` };
  }
}
