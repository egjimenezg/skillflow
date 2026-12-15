import { describe, expect, it } from "vitest";

import { richTextParts } from "./richText";

describe("richTextParts", () => {
  it("sets apart code in backticks and bold text, telling paths from other code", () => {
    expect(richTextParts("Call `summary(orders)` in `api/report.py` — **never** with an empty list.")).toEqual([
      { kind: "text", text: "Call " },
      { kind: "code", text: "summary(orders)" },
      { kind: "text", text: " in " },
      { kind: "path", text: "api/report.py" },
      { kind: "text", text: " — " },
      { kind: "strong", text: "never" },
      { kind: "text", text: " with an empty list." },
    ]);
  });

  it("finds code the model left bare", () => {
    const text = "When no order is paid, average(totals) in src/stats.py:2 divides by len(values), raising ZeroDivisionError; "
      + "order.total and MAX_RETRIES are fine, as are is_paid, __init__ and fetchOrders.";

    expect(richTextParts(text).filter((part) => part.kind !== "text")).toEqual([
      { kind: "call", text: "average(totals)" },
      { kind: "path", text: "src/stats.py:2" },
      { kind: "call", text: "len(values)" },
      { kind: "name", text: "ZeroDivisionError" },
      { kind: "name", text: "order.total" },
      { kind: "name", text: "MAX_RETRIES" },
      { kind: "name", text: "is_paid" },
      { kind: "name", text: "__init__" },
      { kind: "name", text: "fetchOrders" },
    ]);
  });

  it("leaves prose alone: abbreviations, product names, sentence ends and plain words", () => {
    const text = "This breaks on GitHub and macOS, e.g. when the cache is cold (see above). It returns early. Version 1.5 is fine.";

    expect(richTextParts(text)).toEqual([{ kind: "text", text }]);
  });

  it("keeps an unclosed backtick as text", () => {
    expect(richTextParts("The `total field")).toEqual([{ kind: "text", text: "The `total field" }]);
  });
});
