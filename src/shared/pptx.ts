import { strFromU8, unzipSync, type Unzipped } from "fflate";

export interface PptxSlide {
  label: string;
  text: string;
  /** The slide's dominant picture, when it has one big enough to act as a background. */
  image?: { bytes: Uint8Array; ext: string };
}

export interface PptxDeck {
  slides: PptxSlide[];
}

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "bmp", "webp"];
/** A picture must cover at least this share of the slide to count as a background. */
const BACKGROUND_SHARE = 0.4;

function xml(files: Unzipped, path: string): Document | null {
  const data = files[path];
  if (!data) return null;
  const doc = new DOMParser().parseFromString(strFromU8(data), "application/xml");
  return doc.getElementsByTagName("parsererror").length ? null : doc;
}

/** Resolves `target` (as written in a .rels file) against the folder of the part that owns the rels. */
function resolve(baseDir: string, target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const out = baseDir.split("/").filter(Boolean);
  for (const part of target.split("/")) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

function relationships(files: Unzipped, partPath: string): Map<string, string> {
  const slash = partPath.lastIndexOf("/");
  const dir = partPath.slice(0, slash);
  const relsPath = `${dir}/_rels/${partPath.slice(slash + 1)}.rels`;
  const map = new Map<string, string>();
  const doc = xml(files, relsPath);
  if (!doc) return map;
  for (const rel of Array.from(doc.getElementsByTagName("Relationship"))) {
    const id = rel.getAttribute("Id");
    const target = rel.getAttribute("Target");
    if (id && target && rel.getAttribute("TargetMode") !== "External") map.set(id, resolve(dir, target));
  }
  return map;
}

/** Text of one `<a:p>` paragraph, with line breaks kept. */
function paragraphText(p: Element): string {
  let out = "";
  for (const child of Array.from(p.children)) {
    if (child.nodeName === "a:br") out += "\n";
    else if (child.nodeName === "a:r" || child.nodeName === "a:fld") {
      for (const t of Array.from(child.getElementsByTagName("a:t"))) out += t.textContent ?? "";
    }
  }
  return out.replace(/\u000b/g, "\n").trim();
}

function shapeParagraphs(shape: Element): string[] {
  return Array.from(shape.getElementsByTagName("a:p"))
    .map(paragraphText)
    .filter(Boolean);
}

function areaOf(el: Element): number {
  const ext = el.getElementsByTagName("a:ext")[0];
  const cx = Number(ext?.getAttribute("cx") ?? 0);
  const cy = Number(ext?.getAttribute("cy") ?? 0);
  return cx * cy;
}

function extOf(path: string): string {
  return (path.split(".").pop() ?? "").toLowerCase();
}

function parseSlide(files: Unzipped, path: string, index: number, slideArea: number): PptxSlide | null {
  const doc = xml(files, path);
  if (!doc) return null;

  let title = "";
  const body: string[] = [];
  const shapes = Array.from(doc.getElementsByTagName("*")).filter(
    (e) => e.nodeName === "p:sp" || e.nodeName === "p:graphicFrame",
  );
  for (const shape of shapes) {
    const ph = shape.getElementsByTagName("p:ph")[0];
    const type = ph?.getAttribute("type") ?? "";
    if (["sldNum", "dt", "ftr", "hdr"].includes(type)) continue;
    const paras = shapeParagraphs(shape);
    if (!paras.length) continue;
    if ((type === "title" || type === "ctrTitle") && !title) title = paras.join(" ");
    else body.push(...paras);
  }

  // Pick the biggest picture; it only counts as a background when it fills a good part of the slide.
  let image: PptxSlide["image"];
  const rels = relationships(files, path);
  let best = 0;
  const candidates = [
    ...Array.from(doc.getElementsByTagName("p:pic")).map((pic) => ({ el: pic, area: areaOf(pic) })),
    ...Array.from(doc.getElementsByTagName("p:bg")).map((bg) => ({ el: bg, area: slideArea })),
  ];
  for (const { el, area } of candidates) {
    const blip = el.getElementsByTagName("a:blip")[0];
    const target = blip && rels.get(blip.getAttribute("r:embed") ?? "");
    if (!target || area <= best || area < slideArea * BACKGROUND_SHARE) continue;
    const ext = extOf(target);
    const bytes = files[target];
    if (bytes && IMAGE_EXT.includes(ext)) {
      image = { bytes, ext };
      best = area;
    }
  }

  return { label: title || `Slide ${index + 1}`, text: body.length ? body.join("\n") : title, image };
}

/** Reads a .pptx file: one slide per slide, in presentation order. Throws on anything that isn't a PowerPoint file. */
export function parsePptx(buffer: ArrayBuffer): PptxDeck {
  let files: Unzipped;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch {
    throw new Error("This isn't a .pptx file. Old .ppt files must be saved as .pptx in PowerPoint first.");
  }
  const presentation = xml(files, "ppt/presentation.xml");
  if (!presentation) throw new Error("This file has no PowerPoint presentation in it.");

  const size = presentation.getElementsByTagName("p:sldSz")[0];
  const slideArea = Number(size?.getAttribute("cx") ?? 9144000) * Number(size?.getAttribute("cy") ?? 6858000);

  // Slide order lives in presentation.xml; the file names (slide1.xml …) don't follow reordering.
  const rels = relationships(files, "ppt/presentation.xml");
  let paths = Array.from(presentation.getElementsByTagName("p:sldId"))
    .map((s) => rels.get(s.getAttribute("r:id") ?? ""))
    .filter((p): p is string => !!p && !!files[p]);
  if (!paths.length) {
    paths = Object.keys(files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/.test(p))
      .sort((a, b) => Number(a.match(/\d+/g)!.pop()) - Number(b.match(/\d+/g)!.pop()));
  }
  if (!paths.length) throw new Error("This presentation has no slides.");

  const slides: PptxSlide[] = [];
  paths.forEach((p, i) => {
    const slide = parseSlide(files, p, i, slideArea);
    if (slide) slides.push(slide);
  });
  return { slides };
}
