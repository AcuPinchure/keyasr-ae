import { describe, expect, it } from "vitest";

import { parseTermLines } from "./dictionary";

describe("parseTermLines", () => {
  it("splits on the first |, splits bare lines on separators, drops empties, dedupes", () => {
    expect(
      parseTermLines("KEYPO | 社群聆聽，意藍的產品\nOpView、Ecosia\n | 沒有詞\nC++ | \nkeypo"),
    ).toEqual([
      { term: "KEYPO", description: "社群聆聽，意藍的產品" },
      { term: "OpView", description: null },
      { term: "Ecosia", description: null },
      { term: "C++", description: null },
    ]);
  });

  it("keeps the first casing but takes a later description", () => {
    expect(parseTermLines("KEYPO\nkeypo | 產品")).toEqual([
      { term: "KEYPO", description: "產品" },
    ]);
  });

  it("only splits on the first bar", () => {
    expect(parseTermLines("a | b | c")).toEqual([{ term: "a", description: "b | c" }]);
  });

  it("handles CRLF and all separators", () => {
    expect(parseTermLines("a,b，c;d；e\r\nf")).toEqual(
      ["a", "b", "c", "d", "e", "f"].map((term) => ({ term, description: null })),
    );
  });
});
