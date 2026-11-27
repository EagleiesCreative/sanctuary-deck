import { describe, expect, it } from "vitest";
import { blockAt, moveBlock } from "./reorder";

const H = (t: string): { t: string; header?: boolean } => ({ t, header: true });
const I = (t: string): { t: string; header?: boolean } => ({ t });

describe("blockAt", () => {
  const list = [I("a"), H("S1"), I("b"), I("c"), H("S2"), I("d")];
  it("is one row for an item", () => expect(blockAt(list, 2)).toEqual({ from: 2, count: 1 }));
  it("takes a section up to the next one", () => expect(blockAt(list, 1)).toEqual({ from: 1, count: 3 }));
  it("takes the last section to the end", () => expect(blockAt(list, 4)).toEqual({ from: 4, count: 2 }));
});

describe("moveBlock", () => {
  const abc = ["a", "b", "c", "d", "e"];
  it("moves a row down", () => {
    const r = moveBlock(abc, 0, 1, 3)!;
    expect(r.list).toEqual(["b", "c", "a", "d", "e"]);
    expect(abc.map((_, i) => r.map(i))).toEqual([2, 0, 1, 3, 4]);
  });
  it("moves a row up", () => {
    const r = moveBlock(abc, 3, 1, 1)!;
    expect(r.list).toEqual(["a", "d", "b", "c", "e"]);
    expect(abc.map((_, i) => r.map(i))).toEqual([0, 2, 3, 1, 4]);
  });
  it("moves a block to the end", () => {
    const r = moveBlock(abc, 1, 2, 5)!;
    expect(r.list).toEqual(["a", "d", "e", "b", "c"]);
    expect(abc.map((_, i) => r.list[r.map(i)])).toEqual(abc);
  });
  it("moves a block to the start", () => {
    const r = moveBlock(abc, 3, 2, 0)!;
    expect(r.list).toEqual(["d", "e", "a", "b", "c"]);
    expect(abc.map((_, i) => r.list[r.map(i)])).toEqual(abc);
  });
  it("does nothing when dropped on itself", () => {
    expect(moveBlock(abc, 1, 2, 1)).toBeNull();
    expect(moveBlock(abc, 1, 2, 2)).toBeNull();
    expect(moveBlock(abc, 1, 2, 3)).toBeNull();
  });
  it("keeps out-of-range indices (nothing live)", () => expect(moveBlock(abc, 0, 1, 3)!.map(-1)).toBe(-1));
});
