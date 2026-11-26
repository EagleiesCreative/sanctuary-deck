import { describe, expect, it } from "vitest";
import { CQH, CQW, lookCss, objectName } from "./objects";

describe("slide objects", () => {
  it("turns a look into CSS", () => {
    const css = lookCss({ rotate: 8, flipH: true, opacity: 0.5, fill: "#c0392b", stroke: { color: "#fff", width: 1 }, radius: 2, shadow: true }, "rect", CQH);
    expect(css).toContain("transform:rotate(8deg) scale(-1,1)");
    expect(css).toContain("opacity:0.5");
    expect(css).toContain("background-color:#c0392b");
    expect(css).toContain("box-shadow:inset 0 0 0 1cqh #fff");
    expect(css).toContain("border-radius:2cqh");
    expect(css).toContain("filter:drop-shadow");
  });

  it("gives shapes a white fill and ellipses round corners, and leaves plain text alone", () => {
    expect(lookCss({}, "ellipse", CQH)).toContain("background-color:#ffffff");
    expect(lookCss({}, "ellipse", CQH)).toContain("border-radius:50%");
    expect(lookCss({}, "text", CQH)).toBe("");
    expect(lookCss({ hidden: true }, "text", CQH)).toBe("visibility:hidden");
  });

  it("sizes thumbnails by their width", () => {
    expect(lookCss({ radius: 10 }, "rect", CQW)).toContain("border-radius:5.625cqw");
  });

  it("names objects from their name, words, file or kind", () => {
    expect(objectName({ name: "Logo", text: "", kind: "image" })).toBe("Logo");
    expect(objectName({ text: "Welcome\nsecond line", kind: "text" })).toBe("Welcome");
    expect(objectName({ text: "", kind: "image", path: "C:\\media\\cross.png" })).toBe("cross.png");
    expect(objectName({ text: "" })).toBe("Text");
    expect(objectName({ text: "", kind: "ellipse" })).toBe("Ellipse");
  });
});
