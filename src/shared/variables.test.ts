import { describe, expect, it } from "vitest";
import type { Slide, Song, TextBox } from "./types";
import { asVariables, boxText, cleanVariables, continuationSlide, setVariableBoxes, slideLayout, varValue, variableLayoutKey, variablesIn } from "./variables";

const box = (id: string, text: string, variable?: string): TextBox => ({ id, kind: "text", text, frame: { x: 0, y: 90, w: 50, h: 10 }, ...(variable ? { variable } : {}) });
const song = (title: string, slides: Slide[]): Song => ({ id: title, title, author: "", slides });

describe("slide variables", () => {
  it("shows the playlist's value, matching names without regard to case or spaces", () => {
    const b = box("a", "Worship leader", "Worship  Leader");
    expect(boxText(b, { "worship leader": "Ps. Andi" })).toBe("Ps. Andi");
    expect(varValue({ "Worship leader": "Ps. Andi" }, " WORSHIP leader ")).toBe("Ps. Andi");
  });

  it("falls back to the box's own text when the value is missing or blank", () => {
    const b = box("a", "© CCLI 123", "Copyright");
    expect(boxText(b, undefined)).toBe("© CCLI 123");
    expect(boxText(b, { Copyright: "   " })).toBe("© CCLI 123");
    expect(boxText(box("b", "plain"), { Copyright: "x" })).toBe("plain");
  });

  it("lists each variable once, with the songs that use it and their own texts", () => {
    const a = song("A", [{ id: "1", label: "V", text: "", boxes: [box("x", "Leader", "Leader"), box("y", "© A", "Copyright")] }]);
    const b = song("B", [{ id: "2", label: "V", text: "", boxes: [box("z", "Leader", "leader"), box("w", "© B", "Copyright")] }]);
    expect(variablesIn([a, b])).toEqual([
      { name: "Leader", songs: ["A", "B"], defaults: ["Leader"] },
      { name: "Copyright", songs: ["A", "B"], defaults: ["© A", "© B"] },
    ]);
  });

  it("drops blank values and non-strings", () => {
    expect(cleanVariables({ " Leader ": "Andi", Empty: "  " })).toEqual({ Leader: "Andi" });
    expect(cleanVariables({ Empty: "" })).toBeUndefined();
    expect(asVariables({ Leader: "Andi", n: 3 })).toEqual({ Leader: "Andi" });
    expect(asVariables(["x"])).toBeUndefined();
  });
});

describe("new slides keep the layout", () => {
  const from: Slide = {
    id: "s1",
    label: "Verse 1",
    text: "Line one",
    footer: "John 3:16",
    presetId: "lyrics",
    frame: { x: 5, y: 5, w: 90, h: 70 },
    boxes: [box("b1", "Leader", "Leader"), box("b2", "© 2020")],
    textBelow: 1,
    audio: { path: "a.mp3", name: "a" },
  };

  it("copies style, position and boxes with new ids, but not the words, footer or audio", () => {
    const sl = continuationSlide(from, "Verse 1", "Line two");
    expect(sl.text).toBe("Line two");
    expect(sl.presetId).toBe("lyrics");
    expect(sl.frame).toEqual(from.frame);
    expect(sl.frame).not.toBe(from.frame);
    expect(sl.boxes?.map((b) => b.text)).toEqual(["Leader", "© 2020"]);
    expect(sl.boxes?.map((b) => b.id)).not.toContain("b1");
    expect(sl.textBelow).toBe(1);
    expect(sl.footer).toBeUndefined();
    expect(sl.audio).toBeUndefined();
    expect(slideLayout(undefined)).toEqual({});
  });

  it("puts a preset's variable boxes on a slide, keeping its own words and other objects", () => {
    const sl: Slide = { id: "s", label: "V", text: "", boxes: [box("pic", "", undefined), box("old", "© Mine", "Copyright")], textBelow: 1 };
    sl.boxes![0].kind = "image";
    setVariableBoxes(sl, [box("t1", "Leader", "Leader"), box("t2", "© Template", "copyright")]);
    expect(sl.boxes?.map((b) => [b.kind, b.variable ?? "", b.text])).toEqual([
      ["image", "", ""],
      ["text", "Leader", "Leader"],
      ["text", "copyright", "© Mine"],
    ]);
    expect(sl.textBelow).toBe(1);
    expect(variableLayoutKey(sl.boxes!.slice(1))).toBe(variableLayoutKey([box("q", "x", "leader"), box("r", "y", "Copyright")]));
  });
});
