// ---------------------------------------------------------------- audio settings (Preferences ▸ Audio)

// The output's volume and delay (applied in the backend's audio engine, src-tauri/src/audio.rs,
// to everything the app plays) and each audio input's gain and delay (applied to the live stream's
// sound, src-tauri/src/stream.rs). Kept on this computer: devices belong to the machine.

export interface AudioOutputSettings {
  /** 0–100 %. */
  volume: number;
  /** Holds all sound back, to line it up with a projector or LED wall that shows the picture late. */
  delayMs: number;
}

export interface AudioInputSettings {
  /** −30 to +30 dB. */
  gainDb: number;
  /** Holds the input back, to line it up with a camera that arrives late. */
  delayMs: number;
}

export const AUDIO_OUTPUT_STORAGE = "stagecast.audio.output";
export const AUDIO_INPUTS_STORAGE = "stagecast.audio.inputs";
export const MAX_DELAY_MS = 2000;
export const DEFAULT_INPUT: AudioInputSettings = { gainDb: 0, delayMs: 0 };

const num = (v: unknown, lo: number, hi: number, fallback: number): number => {
  const n = Number(v);
  return v !== null && v !== "" && Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fallback;
};
export const clampDelay = (v: unknown): number => Math.round(num(v, 0, MAX_DELAY_MS, 0));
export const clampGain = (v: unknown): number => Math.round(num(v, -30, 30, 0) * 10) / 10;

function read(key: string): unknown {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null");
  } catch {
    return null;
  }
}
function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage unavailable: the settings last until restart */
  }
}

export function loadAudioOutput(): AudioOutputSettings {
  const raw = read(AUDIO_OUTPUT_STORAGE) as Partial<AudioOutputSettings> | null;
  return { volume: Math.round(num(raw?.volume, 0, 100, 100)), delayMs: clampDelay(raw?.delayMs) };
}
export const saveAudioOutput = (s: AudioOutputSettings): void => write(AUDIO_OUTPUT_STORAGE, s);

/** Every input's settings, by input name. */
export function loadAudioInputs(): Record<string, AudioInputSettings> {
  const raw = read(AUDIO_INPUTS_STORAGE);
  const out: Record<string, AudioInputSettings> = {};
  if (raw && typeof raw === "object") {
    for (const [name, v] of Object.entries(raw as Record<string, Partial<AudioInputSettings> | null>)) {
      out[name] = { gainDb: clampGain(v?.gainDb), delayMs: clampDelay(v?.delayMs) };
    }
  }
  return out;
}
export const saveAudioInputs = (all: Record<string, AudioInputSettings>): void => write(AUDIO_INPUTS_STORAGE, all);

/** One input's settings (the defaults for an input never touched). */
export const inputSettings = (name: string): AudioInputSettings => loadAudioInputs()[name] ?? { ...DEFAULT_INPUT };

/** The backend's arguments for the output settings: volume as a gain (1 = as recorded). */
export const outputArgs = (s: AudioOutputSettings): { delayMs: number; volume: number } => ({ delayMs: s.delayMs, volume: s.volume / 100 });

/** A level in dBFS as a meter width in % (−60 dB … 0 dB). */
export const meterPercent = (db: number): number => Math.max(0, Math.min(100, ((db + 60) / 60) * 100));
