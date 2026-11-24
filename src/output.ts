import { emit, listen } from "@tauri-apps/api/event";
import { applyKeyColor, createRenderer, EMPTY_FRAME, savedKeyColor, savedStageLayout } from "./shared/render";
import type { Frame, Role, StageLayout } from "./shared/types";

// Key colour from Preferences ▸ Displays; changes apply live.
applyKeyColor(savedKeyColor());
void listen<string>("key-color", (e) => applyKeyColor(e.payload));

const params = new URLSearchParams(window.location.search);
const requested = params.get("role");
const ROLES: Role[] = ["audience", "stage", "stream", "key", "chroma"];
const role: Role = ROLES.includes(requested as Role) ? (requested as Role) : "audience";

const renderer = createRenderer(document.getElementById("out")!, role, savedStageLayout());
renderer.update(EMPTY_FRAME);
// Stage layout from Preferences ▸ Displays; changes apply live.
void listen<StageLayout>("stage-layout", (e) => renderer.setLayout?.(e.payload));

void listen<Frame>("frame", (e) => renderer.update(e.payload));
// Ask the operator window for the current frame now that we're listening.
void emit("output-ready", { role });

// Esc closes a windowed/fullscreen output as an escape hatch.
window.addEventListener("keydown", (e) => {
  if (e.key === "Escape") window.close();
});
