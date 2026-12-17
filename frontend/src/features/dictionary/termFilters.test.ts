import { describe, expect, it } from "vitest";

import type { DictionaryTerm } from "@/lib/api/dictionary";

import { filterTerms } from "./termFilters";

const t = (id: string, term: string, description: string | null, group_ids: string[]) =>
  ({ id, term, description, group_ids, created_at: "", updated_at: "" }) as DictionaryTerm;

const TERMS = [
  t("1", "KEYPO", "社群聆聽", ["a"]),
  t("2", "OpView", null, []),
  t("3", "心房顫動", "Atrial fibrillation", ["b"]),
  t("4", "林口長庚", null, ["a", "b"]),
];

const ids = (rows: DictionaryTerm[]) => rows.map((r) => r.id);

describe("filterTerms", () => {
  it("all returns everything", () => expect(ids(filterTerms(TERMS, "all", ""))).toEqual(["1", "2", "3", "4"]));
  it("ungrouped returns terms without groups", () =>
    expect(ids(filterTerms(TERMS, "ungrouped", ""))).toEqual(["2"]));
  it("groupIds is a union", () =>
    expect(ids(filterTerms(TERMS, { groupIds: ["a", "b"] }, ""))).toEqual(["1", "3", "4"]));
  it("search matches term case-insensitively and description", () => {
    expect(ids(filterTerms(TERMS, "all", "keypo"))).toEqual(["1"]);
    expect(ids(filterTerms(TERMS, "all", "FIBRILLATION"))).toEqual(["3"]);
  });
  it("combines scope and search", () =>
    expect(ids(filterTerms(TERMS, { groupIds: ["b"] }, "林口"))).toEqual(["4"]));
});
