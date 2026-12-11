// Injected into generation prompts. A .ts string, not guide.md: gen-schemas runs under tsx, which cannot import ?raw.
// The runtime rules are those of spec.md "Lab runtimes and sandboxing" and DECISIONS.md "## #35".
export const generationGuide = `Use code_lab only when the query is about programming. At most one lab (code_lab or simulation_lab) per lesson.
- Starter files run but are incomplete: they fail a test. referenceSolution (editable files only) passes every test. explanation must not contain the full solution.
- tests: 2 to 10, visible and hidden ones, weights summing to 1. stdout compares expectedStdout (deterministic output); assert runs code. points 5 to 50.
- javascript, typescript: files are scripts in one scope, no import or export. Tests join them in path order, so name them in dependency order. stdin is a global string. assert code throws to fail.
- python: standard library only. assert tests run the entry under its module name (main for main.py), so an if __name__ == "__main__": block does not run, then run code in that namespace.
- sql: sqlSetup creates and seeds the tables. Output per result set: a header and one line per row, joined by | (a|b), an empty line between sets. assert passes when the first column of the first row of code's last result set is not NULL, 0 or ''. stdout tests must not rely on output from a failing statement.`;
