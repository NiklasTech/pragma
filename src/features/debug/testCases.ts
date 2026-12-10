/** Finds the tests in a file, so one of them can run under the debugger. */

export type TestKind = "js" | "python" | "go" | "rust";

export interface TestCase {
  /** 1-based line of the test's start. */
  line: number;
  name: string;
  kind: TestKind;
  /** The pytest class the test is a method of. */
  scope?: string;
}

export function testKind(path: string): TestKind | null {
  const normalized = path.replace(/\\/g, "/");
  if (
    /\.(test|spec)\.[cm]?[jt]sx?$/.test(normalized) ||
    /\/__tests__\/[^/]+\.[cm]?[jt]sx?$/.test(normalized)
  ) {
    return "js";
  }
  if (/(^|\/)test_[^/]*\.py$/.test(normalized) || normalized.endsWith("_test.py")) return "python";
  if (normalized.endsWith("_test.go")) return "go";
  if (normalized.endsWith(".rs")) return "rust";
  return null;
}

const JS_TEST =
  /^\s*(?:it|test|describe)(?:\.(?:only|skip|concurrent|sequential|todo|fails))*\s*\(\s*(['"`])((?:\\.|(?!\1).)*)\1/;
const PY_CLASS = /^(\s*)class\s+(Test\w*)\b/;
const PY_TEST = /^(\s*)(?:async\s+)?def\s+(test\w*)\s*\(/;
const GO_TEST = /^func\s+(Test\w*)\s*\(\s*\w+\s+\*testing\.T\s*\)/;
const RUST_TEST_ATTR = /^\s*#\[(?:[\w:]+::)?test\b/;
const RUST_FN = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+(\w+)/;

export function findTests(path: string, text: string): TestCase[] {
  const kind = testKind(path);
  if (!kind) return [];
  const lines = text.split(/\r?\n/);
  const tests: TestCase[] = [];
  let pyClass: { indent: number; name: string } | null = null;
  let rustPending = false;

  lines.forEach((line, index) => {
    const number = index + 1;
    if (kind === "js") {
      const match = JS_TEST.exec(line);
      if (match) tests.push({ line: number, name: match[2].replace(/\\(.)/g, "$1"), kind });
    } else if (kind === "python") {
      if (!line.trim()) return;
      const indent = line.length - line.trimStart().length;
      if (pyClass && indent <= pyClass.indent) pyClass = null;
      const classMatch = PY_CLASS.exec(line);
      if (classMatch) {
        pyClass = { indent: classMatch[1].length, name: classMatch[2] };
        return;
      }
      const match = PY_TEST.exec(line);
      if (match) {
        const scope = pyClass && match[1].length > pyClass.indent ? pyClass.name : undefined;
        tests.push({ line: number, name: match[2], kind, scope });
      }
    } else if (kind === "go") {
      const match = GO_TEST.exec(line);
      if (match) tests.push({ line: number, name: match[1], kind });
    } else {
      if (RUST_TEST_ATTR.test(line)) {
        rustPending = true;
        return;
      }
      if (!rustPending) return;
      const match = RUST_FN.exec(line);
      if (match) {
        tests.push({ line: number, name: match[1], kind });
        rustPending = false;
      } else if (line.trim() && !line.trim().startsWith("#[") && !line.trim().startsWith("//")) {
        rustPending = false;
      }
    }
  });
  return tests;
}

/** The test the line belongs to: the last one that starts at or above it. */
export function testAtLine(tests: readonly TestCase[], line: number): TestCase | undefined {
  let found: TestCase | undefined;
  for (const test of tests) {
    if (test.line > line) break;
    found = test;
  }
  return found;
}
