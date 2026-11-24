import { icon } from "../shared/icons";
import { ui, lib } from "./state";
import { $, esc, plural, SVG } from "./dom";

// ---------------------------------------------------------------- library: songs

export function renderLibrary(): void {
  const q = ui.query.trim().toLowerCase();
  const all = lib.songs.filter((s) => !s.kind || s.kind === "song");
  $("count-songs").textContent = String(all.length);
  const songs = all
    .filter((s) => !q || s.title.toLowerCase().includes(q) || s.author.toLowerCase().includes(q))
    .sort((a, b) => a.title.localeCompare(b.title));
  $("library").innerHTML = songs.length
    ? songs
        .map(
          (s) => `<li class="song${s.id === ui.librarySel ? " selected" : ""}" data-act="pick" data-id="${esc(s.id)}" tabindex="0" title="Double-click to add to the playlist">
            <span class="kind">${icon("music", 14)}</span>
            <span class="body"><span class="title">${esc(s.title)}</span><span class="sub">${plural(s.slides.length, "slide")}${s.author ? ` · ${esc(s.author)}` : ""}</span></span>
            <span class="actions">
              <button data-act="edit" data-id="${esc(s.id)}" title="Edit" aria-label="Edit ${esc(s.title)}">${SVG.pencil}</button>
              <button data-act="add" data-id="${esc(s.id)}" title="Add to playlist" aria-label="Add ${esc(s.title)} to playlist">${SVG.plus}</button>
            </span>
          </li>`,
        )
        .join("")
    : `<li class="empty" style="grid-column:1/-1">${q ? "No matching songs." : "No songs yet. Press + under the slides, or paste text."}</li>`;
}
