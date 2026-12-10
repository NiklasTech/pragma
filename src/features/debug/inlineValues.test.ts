import { describe, expect, it } from "vite-plus/test";

import { expressionAt, inlineValues } from "./inlineValues";

const variable = (name: string, value: string) => ({ name, value, variablesReference: 0 });

describe("inlineValues", () => {
  const lines = [
    "function sum(items) {",
    "  let total = 0; // total so far",
    "  for (const item of items) {",
    "    total += item * factor.value;",
    "  }",
  ];
  const lineText = (line: number) => lines[line - 1] ?? "";

  it("lists the variables each line names, up to the paused line", () => {
    const values = inlineValues(lineText, 4, [
      variable("items", "Array(3) [1, 2, 3]"),
      variable("total", "3"),
      variable("item", "2"),
      variable("value", "not a variable"),
    ]);
    expect(values).toEqual([
      { line: 1, text: "items = Array(3) [1, 2, 3]" },
      { line: 2, text: "total = 3" },
      { line: 3, text: "item = 2, items = Array(3) [1, 2, 3]" },
      { line: 4, text: "total = 3, item = 2" },
    ]);
  });

  it("clips long values and shows nothing without variables", () => {
    const [value] = inlineValues(() => "x", 1, [variable("x", "a".repeat(60))]);
    expect(value.text).toBe(`x = ${"a".repeat(40)}…`);
    expect(inlineValues(lineText, 4, [])).toEqual([]);
  });
});

describe("expressionAt", () => {
  it("takes the dotted path up to the identifier under the cursor", () => {
    const text = "  return user.address.city + other";
    expect(expressionAt(text, text.indexOf("address") + 2)).toEqual({
      from: 9,
      to: 21,
      text: "user.address",
    });
    expect(expressionAt(text, text.indexOf("other"))?.text).toBe("other");
    expect(expressionAt(text, text.indexOf("+"))).toBeNull();
    expect(expressionAt("x = 42", 5)).toBeNull();
  });
});
