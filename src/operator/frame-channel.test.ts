import { describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn() }));
const { packPicture } = await import("./frame-channel");

describe("picture channel", () => {
  it("packs the header length, header and pixels", () => {
    const m = packPicture({ source: "a", transport: "ndi", w: 1, h: 1 }, new Uint8Array([1, 2, 3, 4]));
    const len = new DataView(m.buffer).getUint32(0, true);
    expect(JSON.parse(new TextDecoder().decode(m.slice(4, 4 + len)))).toEqual({ source: "a", transport: "ndi", w: 1, h: 1 });
    expect([...m.slice(4 + len)]).toEqual([1, 2, 3, 4]);
  });
});
