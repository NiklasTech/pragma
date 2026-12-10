import { describe, expect, it } from "vite-plus/test";

import { findTests, testAtLine, testKind } from "./testCases";

describe("testKind", () => {
  it("knows test files by name", () => {
    expect(testKind("/p/src/sum.test.ts")).toBe("js");
    expect(testKind("/p/src/__tests__/sum.jsx")).toBe("js");
    expect(testKind("/p/tests/test_api.py")).toBe("python");
    expect(testKind("/p/store/save_test.go")).toBe("go");
    expect(testKind("/p/src/lib.rs")).toBe("rust");
    expect(testKind("/p/src/sum.ts")).toBeNull();
    expect(testKind("/p/app.py")).toBeNull();
  });
});

describe("findTests", () => {
  it("finds it, test and describe calls with their names", () => {
    const text = [
      'describe("sum", () => {',
      "  it('adds \\'one\\'', () => {",
      "    expect(1).toBe(1);",
      "  });",
      "  test.only(`subtracts`, () => {});",
      "});",
    ].join("\n");
    expect(findTests("/p/sum.test.ts", text)).toEqual([
      { line: 1, name: "sum", kind: "js" },
      { line: 2, name: "adds 'one'", kind: "js" },
      { line: 5, name: "subtracts", kind: "js" },
    ]);
  });

  it("finds pytest functions and the class of a test method", () => {
    const text = [
      "def test_top():",
      "    pass",
      "",
      "class TestUsers:",
      "    def helper(self):",
      "        pass",
      "    async def test_get(self):",
      "        pass",
      "",
      "def test_after():",
      "    pass",
    ].join("\n");
    expect(findTests("/p/test_api.py", text)).toEqual([
      { line: 1, name: "test_top", kind: "python", scope: undefined },
      { line: 7, name: "test_get", kind: "python", scope: "TestUsers" },
      { line: 10, name: "test_after", kind: "python", scope: undefined },
    ]);
  });

  it("finds Go and Rust tests", () => {
    const go = "func TestSave(t *testing.T) {\n}\nfunc helper() {}\n";
    expect(findTests("/p/save_test.go", go)).toEqual([{ line: 1, name: "TestSave", kind: "go" }]);

    const rust = [
      "#[test]",
      "fn adds() {}",
      "#[tokio::test]",
      "#[ignore]",
      "async fn waits() {}",
      "fn helper() {}",
    ].join("\n");
    expect(findTests("/p/src/lib.rs", rust)).toEqual([
      { line: 2, name: "adds", kind: "rust" },
      { line: 5, name: "waits", kind: "rust" },
    ]);
  });
});

describe("testAtLine", () => {
  it("picks the nearest test that starts at or above the line", () => {
    const tests = findTests("/p/a.test.ts", 'it("a", () => {\n\n});\nit("b", () => {\n});');
    expect(testAtLine(tests, 2)?.name).toBe("a");
    expect(testAtLine(tests, 4)?.name).toBe("b");
    expect(testAtLine(tests, 0)).toBeUndefined();
  });
});
