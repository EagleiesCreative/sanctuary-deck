// ---------------------------------------------------------------- live video inputs

// Cameras and capture cards (anything the system lists as a video input: a webcam, a USB capture
// card, an HDMI grabber, a virtual camera) for the media layer. Each window opens the device for
// itself; inside one window everything showing the same device shares one stream, and the device
// is closed again once nothing in that window shows it.

export interface CameraInfo {
  deviceId: string;
  label: string;
}

/** Ask for this size; a device that can't do it gives its nearest. */
const IDEAL = { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 30 } };

const open = new Map<string, { stream: Promise<MediaStream>; users: number }>();

/** Why the last attempt to reach cameras failed, in words for the person (empty when it worked). */
export let cameraProblem = "";

function describe(err: unknown): string {
  const name = (err as { name?: string })?.name ?? "";
  if (name === "NotAllowedError") return "Camera access was refused. Allow it in System Settings ▸ Privacy & Security ▸ Camera, then try again.";
  if (name === "NotFoundError" || name === "OverconstrainedError") return "That camera or capture card isn't available now.";
  if (name === "NotReadableError") return "The camera is in use by another app, or couldn't be started.";
  return `The camera couldn't be opened (${name || String(err)}).`;
}

/** True where this window can use cameras at all. */
export const camerasSupported = (): boolean => !!navigator.mediaDevices?.getUserMedia;

function acquire(deviceId: string): Promise<MediaStream> {
  let entry = open.get(deviceId);
  if (!entry) {
    const stream = navigator.mediaDevices.getUserMedia({ video: { deviceId: { exact: deviceId }, ...IDEAL }, audio: false });
    entry = { stream, users: 0 };
    open.set(deviceId, entry);
    // A device that couldn't be opened is forgotten, so the next try asks again.
    stream.then(
      () => (cameraProblem = ""),
      (err: unknown) => {
        cameraProblem = describe(err);
        open.delete(deviceId);
      },
    );
  }
  entry.users++;
  return entry.stream;
}

function release(deviceId: string): void {
  const entry = open.get(deviceId);
  if (!entry) return;
  entry.users--;
  if (entry.users > 0) return;
  open.delete(deviceId);
  void entry.stream.then((s) => s.getTracks().forEach((t) => t.stop())).catch(() => undefined);
}

/**
 * A muted <video> showing a camera. `ready` settles on its first picture (or when the device
 * can't be opened); call `release` when the element is gone.
 */
export function cameraVideo(deviceId: string): { el: HTMLVideoElement; ready: Promise<void>; release: () => void } {
  const el = document.createElement("video");
  el.muted = true;
  el.playsInline = true;
  el.autoplay = true;
  el.style.background = "#000";
  let released = false;
  const ready = acquire(deviceId).then(
    (stream) =>
      new Promise<void>((resolve) => {
        if (released) return resolve();
        el.srcObject = stream;
        el.addEventListener("playing", () => resolve(), { once: true });
        void el.play().catch(() => resolve());
      }),
    (err: unknown) => {
      console.error("camera could not be opened", deviceId, err);
    },
  );
  return {
    el,
    ready,
    release: () => {
      if (released) return;
      released = true;
      el.srcObject = null;
      release(deviceId);
    },
  };
}

/**
 * The cameras and capture cards on this computer. Their names are only given once the user has
 * allowed camera use, so this asks first (the system shows its prompt the first time).
 */
export async function listCameras(): Promise<CameraInfo[]> {
  if (!camerasSupported()) {
    cameraProblem = "This window has no access to cameras (the system's web view doesn't offer them here).";
    return [];
  }
  cameraProblem = "";
  let devices = await navigator.mediaDevices.enumerateDevices();
  // Before access is allowed the system lists cameras without names, or (the Mac's web view) none
  // at all: either way, ask, which shows the system's prompt the first time.
  if (!devices.some((d) => d.kind === "videoinput" && d.label)) {
    try {
      // Waits for the person to answer the system's prompt, but not for ever.
      const ask = navigator.mediaDevices.getUserMedia({ video: true, audio: false });
      // Only asked to unlock the names: whenever it opens, close it again.
      void ask.then((st) => st.getTracks().forEach((t) => t.stop())).catch(() => undefined);
      await Promise.race([ask, new Promise<never>((_, reject) => window.setTimeout(() => reject(new Error("no answer")), 20000))]);
      cameraProblem = "";
      devices = await navigator.mediaDevices.enumerateDevices();
    } catch (err) {
      // Not allowed (or no answer yet): list what can be listed, and say why.
      cameraProblem = describe(err);
    }
  }
  return devices
    .filter((d) => d.kind === "videoinput" && d.deviceId)
    .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }));
}
