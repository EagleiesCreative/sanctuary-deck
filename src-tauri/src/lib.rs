mod audio;
mod bundle;
mod feeds;
mod frames;
mod listen;
mod models;
mod ndi;
mod omt;
mod opened;
mod remote;
mod senders;
mod shared;
mod slides;
mod storage;
mod stream;
mod update;

use std::collections::BTreeSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Mutex, OnceLock};

use serde::Serialize;
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindowBuilder,
    WindowEvent,
    menu::{Menu, MenuBuilder, MenuItem, MenuItemBuilder, SubmenuBuilder},
};

static OUTPUT_COUNTER: AtomicU32 = AtomicU32::new(0);
static MEDIA_COUNTER: AtomicU32 = AtomicU32::new(0);
/// Serialises `open_prefs` so two quick calls can't both try to create the window.
static PREFS_LOCK: Mutex<()> = Mutex::new(());
/// Serialises library saves and remembers the last one (see `storage::write_library`).
static SAVE_STATE: Mutex<storage::SaveState> = Mutex::new(storage::SaveState::new());

/// The shared library folder this computer has open (see shared.rs), with its watcher.
struct SharedFolder {
    root: PathBuf,
    known: std::sync::Arc<Mutex<shared::Known>>,
    _watch: shared::Watch,
}
static SHARED: Mutex<Option<SharedFolder>> = Mutex::new(None);

/// Runs `f` with the open shared folder's root and known hashes.
fn with_shared<T>(
    f: impl FnOnce(&std::path::Path, &mut shared::Known) -> Result<T, String>,
) -> Result<T, String> {
    let guard = SHARED.lock().unwrap_or_else(|e| e.into_inner());
    let open = guard.as_ref().ok_or("no shared library folder is open")?;
    let mut known = open.known.lock().unwrap_or_else(|e| e.into_inner());
    f(&open.root, &mut known)
}
// Role names must not contain '-': output labels are split on it (see `parse_output_label`).
const ROLES: [&str; 5] = ["audience", "stage", "stream", "key", "chroma"];
const PREFS_TABS: [&str; 7] = [
    "general",
    "displays",
    "inputs",
    "streaming",
    "audio",
    "library",
    "remote",
];
static FONTS: OnceLock<Vec<String>> = OnceLock::new();

#[derive(Serialize)]
struct MonitorInfo {
    index: usize,
    name: String,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    scale: f64,
    primary: bool,
}

#[derive(Serialize)]
struct OutputInfo {
    label: String,
    monitor_index: usize,
    role: String,
    /// The outputs-list entry this window shows (missing for windows opened the old way).
    out: Option<String>,
}

/// Paints the Windows 11 title bar to match the app (the OS accent colour clashes with the dark UI).
/// Older Windows versions ignore these attributes, so failures are harmless.
#[cfg(windows)]
fn style_titlebar(win: &tauri::WebviewWindow) {
    use std::ffi::c_void;

    #[link(name = "dwmapi")]
    unsafe extern "system" {
        fn DwmSetWindowAttribute(
            hwnd: *mut c_void,
            attr: u32,
            value: *const c_void,
            size: u32,
        ) -> i32;
    }
    const DWMWA_BORDER_COLOR: u32 = 34;
    const DWMWA_CAPTION_COLOR: u32 = 35;
    const DWMWA_TEXT_COLOR: u32 = 36;

    // COLORREF is 0x00BBGGRR.
    let caption: u32 = 0x001d_1a18; // #181a1d
    let border: u32 = 0x002f_2a26; // #262a2f
    let text: u32 = 0x00f9_f5f1; // #f1f5f9

    if let Ok(hwnd) = win.hwnd() {
        let hwnd = hwnd.0 as *mut c_void;
        for (attr, value) in [
            (DWMWA_CAPTION_COLOR, caption),
            (DWMWA_BORDER_COLOR, border),
            (DWMWA_TEXT_COLOR, text),
        ] {
            // SAFETY: hwnd is a live window handle owned by this process and `value` outlives the call.
            unsafe {
                DwmSetWindowAttribute(
                    hwnd,
                    attr,
                    &value as *const u32 as *const c_void,
                    std::mem::size_of::<u32>() as u32,
                );
            }
        }
    }
}

#[cfg(not(windows))]
fn style_titlebar(_win: &tauri::WebviewWindow) {}

/// Output window labels look like `output-<monitor>-<role>-<n>`, then `-<output id>` when opened
/// from the outputs list (the id may itself contain dashes).
fn parse_output_label(label: &str) -> Option<(usize, String, Option<String>)> {
    let mut parts = label.splitn(5, '-');
    if parts.next()? != "output" {
        return None;
    }
    let monitor = parts.next()?.parse().ok()?;
    let role = parts.next()?.to_string();
    let _n = parts.next()?;
    let out = parts.next().filter(|s| !s.is_empty()).map(str::to_string);
    Some((monitor, role, out))
}

/// Output ids go into window labels and URLs: letters, digits and dashes only.
fn clean_output_id(id: &str) -> Option<String> {
    let ok = !id.is_empty()
        && id.len() <= 64
        && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-');
    ok.then(|| id.to_string())
}

#[tauri::command]
fn list_monitors(app: AppHandle) -> Result<Vec<MonitorInfo>, String> {
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let primary = app.primary_monitor().map_err(|e| e.to_string())?;
    Ok(monitors
        .iter()
        .enumerate()
        .map(|(index, m)| MonitorInfo {
            index,
            name: m
                .name()
                .cloned()
                .unwrap_or_else(|| format!("Display {}", index + 1)),
            width: m.size().width,
            height: m.size().height,
            x: m.position().x,
            y: m.position().y,
            scale: m.scale_factor(),
            primary: primary
                .as_ref()
                .map(|p| p.position() == m.position() && p.size() == m.size())
                .unwrap_or(false),
        })
        .collect())
}

#[tauri::command]
fn list_outputs(app: AppHandle) -> Vec<OutputInfo> {
    app.webview_windows()
        .keys()
        .filter_map(|label| {
            parse_output_label(label).map(|(monitor_index, role, out)| OutputInfo {
                label: label.clone(),
                monitor_index,
                role,
                out,
            })
        })
        .collect()
}

fn close_monitor_windows(app: &AppHandle, monitor_index: usize) {
    for (label, win) in app.webview_windows() {
        if let Some((idx, _, _)) = parse_output_label(&label)
            && idx == monitor_index
        {
            let _ = win.destroy();
        }
    }
}

// Window-creating commands must be `async`: a synchronous command runs on the main
// thread, and building a window there deadlocks on Windows.
#[tauri::command]
async fn open_output(
    app: AppHandle,
    monitor_index: usize,
    role: String,
    fullscreen: bool,
    out: Option<String>,
) -> Result<(), String> {
    if !ROLES.contains(&role.as_str()) {
        return Err(format!("unknown output role: {role}"));
    }
    let out = match out {
        Some(id) => Some(clean_output_id(&id).ok_or("bad output id")?),
        None => None,
    };
    let monitors = app.available_monitors().map_err(|e| e.to_string())?;
    let monitor = monitors.get(monitor_index).ok_or("monitor not found")?;

    close_monitor_windows(&app, monitor_index);

    let n = OUTPUT_COUNTER.fetch_add(1, Ordering::Relaxed);
    let (label, url) = match &out {
        Some(id) => (
            format!("output-{monitor_index}-{role}-{n}-{id}"),
            format!("output.html?role={role}&out={id}"),
        ),
        None => (
            format!("output-{monitor_index}-{role}-{n}"),
            format!("output.html?role={role}"),
        ),
    };
    let url = WebviewUrl::App(url.into());
    let pos = monitor.position();
    let size = monitor.size();

    let win = WebviewWindowBuilder::new(&app, &label, url)
        .title(format!("Sanctuary Deck Output ({role})"))
        .decorations(!fullscreen)
        .skip_taskbar(fullscreen)
        .inner_size(960.0, 540.0)
        .build()
        .map_err(|e| e.to_string())?;

    let placed = if fullscreen {
        win.set_position(PhysicalPosition::new(pos.x, pos.y))
            .and_then(|()| win.set_size(PhysicalSize::new(size.width, size.height)))
            .and_then(|()| win.set_fullscreen(true))
    } else {
        win.set_position(PhysicalPosition::new(pos.x + 80, pos.y + 80))
            .inspect(|()| style_titlebar(&win))
    };
    // Don't leave a half-placed output window behind (e.g. on the operator's screen).
    if let Err(e) = placed {
        let _ = win.destroy();
        return Err(e.to_string());
    }
    Ok(())
}

#[tauri::command]
async fn close_output(app: AppHandle, monitor_index: usize) {
    close_monitor_windows(&app, monitor_index);
}

/// Closes the window showing one entry of the outputs list.
#[tauri::command]
async fn close_output_id(app: AppHandle, out: String) {
    for (label, win) in app.webview_windows() {
        if let Some((_, _, Some(id))) = parse_output_label(&label)
            && id == out
        {
            let _ = win.destroy();
        }
    }
}

#[tauri::command]
async fn close_all_outputs(app: AppHandle) {
    for (label, win) in app.webview_windows() {
        if parse_output_label(&label).is_some() {
            let _ = win.destroy();
        }
    }
}

/// Scans installed fonts and returns each family once, by its primary (English) name,
/// sorted case-insensitively, without hidden system faces. Slow: reads every font file.
fn scan_fonts() -> Vec<String> {
    let mut db = fontdb::Database::new();
    db.load_system_fonts();
    // fontdb lists the English family name first; the rest are localized duplicates.
    let unique: BTreeSet<String> = db
        .faces()
        .filter_map(|face| face.families.first().map(|(name, _)| name.clone()))
        .filter(|name| !name.starts_with('.') && !name.is_empty())
        .collect();
    let mut names: Vec<String> = unique.into_iter().collect();
    names.sort_by_key(|n| n.to_lowercase());
    names
}

/// Family names of every font installed on this computer. Scanned once off the async
/// runtime, then served from a cache (fonts installed while the app runs need a restart).
#[tauri::command]
async fn list_fonts() -> Result<Vec<String>, String> {
    if let Some(names) = FONTS.get() {
        return Ok(names.clone());
    }
    let names = tauri::async_runtime::spawn_blocking(scan_fonts)
        .await
        .map_err(|e| e.to_string())?;
    Ok(FONTS.get_or_init(|| names).clone())
}

/// Opens the single Preferences window, or brings it forward on the requested tab if it already exists.
#[tauri::command]
async fn open_prefs(app: AppHandle, tab: String) -> Result<(), String> {
    // "streaming:setup" opens the pane with its setup guide (prefs.ts showPane).
    let pane = tab.split(':').next().unwrap_or_default();
    if !PREFS_TABS.contains(&pane) {
        return Err(format!("unknown preferences tab: {tab}"));
    }
    // No `.await` below, so holding a std mutex here is fine. A poisoned lock only
    // means an earlier call panicked; the window state is still valid.
    let _guard = PREFS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(win) = app.get_webview_window("prefs") {
        let _ = app.emit_to("prefs", "prefs-tab", tab);
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let url = WebviewUrl::App(format!("prefs.html?tab={tab}").into());
    let win = WebviewWindowBuilder::new(&app, "prefs", url)
        .title("Sanctuary Deck — Preferences")
        .inner_size(880.0, 600.0)
        .min_inner_size(760.0, 480.0)
        .center()
        .build()
        .map_err(|e| e.to_string())?;
    style_titlebar(&win);
    Ok(())
}

/// Opens the Layout window (what each screen shows), or brings it forward if it's already open.
#[tauri::command]
async fn open_layout(app: AppHandle) -> Result<(), String> {
    let _guard = PREFS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(win) = app.get_webview_window("layout") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(&app, "layout", WebviewUrl::App("layout.html".into()))
        .title("Layout")
        .inner_size(720.0, 440.0)
        .min_inner_size(520.0, 340.0)
        .center()
        .build()
        .map_err(|e| e.to_string())?;
    style_titlebar(&win);
    Ok(())
}

/// Opens the Inputs window (screens, windows, NDI, web pages and colours to show), or brings it forward.
#[tauri::command]
async fn open_inputs(app: AppHandle) -> Result<(), String> {
    let _guard = PREFS_LOCK.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(win) = app.get_webview_window("inputs") {
        win.show().map_err(|e| e.to_string())?;
        win.set_focus().map_err(|e| e.to_string())?;
        return Ok(());
    }
    let win = WebviewWindowBuilder::new(&app, "inputs", WebviewUrl::App("inputs.html".into()))
        .title("Sanctuary Deck — Inputs")
        .inner_size(820.0, 540.0)
        .min_inner_size(600.0, 380.0)
        .center()
        .build()
        .map_err(|e| e.to_string())?;
    style_titlebar(&win);
    Ok(())
}

/// Where live inputs (screens, windows, NDI) are served for every window: `http://127.0.0.1:<port>`.
#[tauri::command]
async fn feeds_base() -> Result<String, String> {
    feeds::base().await
}

/// Screens, windows and NDI sources that can be shown; `kind` is screens | windows | ndi | all.
#[tauri::command]
async fn capture_sources(kind: String) -> Result<feeds::Sources, String> {
    blocking(move || Ok(feeds::list(&kind))).await
}

/// The feed id for a web page, so the NDI and stream outputs can draw it (see feeds.rs).
#[tauri::command]
fn web_feed(url: String) -> Result<String, String> {
    feeds::web_feed(&url)
}

/// Why a live input isn't showing (no permission, window closed, source gone), if it failed.
#[tauri::command]
fn feed_problem(id: String) -> Option<String> {
    feeds::problem(&id)
}

/// Audio output devices (Preferences ▸ Audio), the system default first.
#[tauri::command]
async fn audio_devices() -> Result<Vec<audio::DeviceInfo>, String> {
    blocking(audio::devices).await
}

/// Picks the output device by name; `None` or "" follows the system default.
#[tauri::command]
async fn audio_set_device(name: Option<String>) -> Result<audio::Status, String> {
    blocking(move || audio::set_device(name)).await
}

/// Plays a file on a channel (`music` | `cue` | `media`), replacing what that channel was playing.
#[tauri::command]
async fn audio_play(
    channel: String,
    path: String,
    volume: Option<f32>,
    looped: Option<bool>,
    fade_in_ms: Option<u64>,
    start_ms: Option<u64>,
) -> Result<audio::Status, String> {
    blocking(move || {
        let ch = audio::Channel::parse(&channel)?;
        audio::play(
            ch,
            audio::PlayArgs {
                path,
                volume: volume.unwrap_or(1.0),
                looped: looped.unwrap_or(false),
                fade_in_ms: fade_in_ms.unwrap_or(0),
                start_ms: start_ms.unwrap_or(0),
            },
        )
    })
    .await
}

/// `stop` (with an optional fade), `pause`, `resume`, `volume` or `seek` on a channel;
/// `mute` / `unmute` (any channel) silence cue and media for a blackout.
#[tauri::command]
async fn audio_control(
    channel: String,
    action: String,
    fade_ms: Option<u64>,
    volume: Option<f32>,
    position_ms: Option<u64>,
) -> Result<(), String> {
    blocking(move || {
        let ch = audio::Channel::parse(&channel)?;
        match action.as_str() {
            "stop" => audio::stop(ch, fade_ms.unwrap_or(0)),
            "pause" => audio::pause(ch),
            "resume" => audio::resume(ch),
            "volume" => audio::volume(ch, volume.unwrap_or(1.0)),
            "seek" => audio::seek(ch, position_ms.unwrap_or(0)),
            "mute" => audio::mute(true, fade_ms.unwrap_or(0)),
            "unmute" => audio::mute(false, fade_ms.unwrap_or(0)),
            other => Err(format!("unknown audio action: {other}")),
        }
    })
    .await
}

/// Opens (or switches to) a shared library folder: reads everything and starts watching it.
/// Other computers' changes arrive as `shared-changed`, `shared-conflicts` and `shared-status`.
#[tauri::command]
async fn shared_open(app: AppHandle, path: String) -> Result<shared::Snapshot, String> {
    blocking(move || {
        let root = PathBuf::from(&path);
        let root = root.canonicalize().unwrap_or(root);
        // Stop watching the old folder first.
        SHARED.lock().unwrap_or_else(|e| e.into_inner()).take();
        let known = std::sync::Arc::new(Mutex::new(shared::Known::new()));
        let snap = shared::open(&root, &mut known.lock().unwrap_or_else(|e| e.into_inner()))?;
        let events = app.clone();
        let watch = shared::watch(root.clone(), known.clone(), move |c| match c {
            shared::Change::Item(item) => {
                let _ = events.emit("shared-changed", &item);
            }
            shared::Change::Removed { kind, id } => {
                let _ = events.emit(
                    "shared-changed",
                    serde_json::json!({ "kind": kind.name(), "id": id, "removed": true }),
                );
            }
            shared::Change::Conflicts(list) => {
                let _ = events.emit("shared-conflicts", &list);
            }
            shared::Change::Offline => {
                let _ = events.emit("shared-status", "offline");
            }
            shared::Change::Online => {
                let _ = events.emit("shared-status", "ok");
            }
        })?;
        *SHARED.lock().unwrap_or_else(|e| e.into_inner()) = Some(SharedFolder {
            root,
            known,
            _watch: watch,
        });
        Ok(snap)
    })
    .await
}

/// Stops using the shared folder (the files stay where they are).
#[tauri::command]
fn shared_close() {
    SHARED.lock().unwrap_or_else(|e| e.into_inner()).take();
}

/// Writes one item, unless someone else changed it since `base` (then a conflict copy is kept).
#[tauri::command]
async fn shared_write(
    kind: String,
    id: String,
    json: String,
    base: Option<String>,
) -> Result<shared::WriteResult, String> {
    blocking(move || {
        let kind = shared::Kind::parse(&kind)?;
        let machine = shared::machine_name();
        with_shared(|root, known| {
            shared::write(root, known, kind, &id, &json, base.as_deref(), &machine)
        })
    })
    .await
}

/// Moves one item to the shared folder's trash, unless someone else changed it since `base`.
#[tauri::command]
async fn shared_delete(
    kind: String,
    id: String,
    base: Option<String>,
) -> Result<shared::WriteResult, String> {
    blocking(move || {
        let kind = shared::Kind::parse(&kind)?;
        with_shared(|root, known| shared::delete(root, known, kind, &id, base.as_deref()))
    })
    .await
}

/// Settles a conflict copy: `useCopy`, `keepItem` or `keepBoth` (with `new_id`).
#[tauri::command]
async fn shared_resolve(
    kind: String,
    file: String,
    choice: String,
    new_id: Option<String>,
) -> Result<Vec<shared::ConflictFile>, String> {
    blocking(move || {
        let kind = shared::Kind::parse(&kind)?;
        let choice = shared::Resolve::parse(&choice)?;
        with_shared(|root, known| {
            shared::resolve(root, known, kind, &file, choice, new_id.as_deref())?;
            Ok(shared::conflicts(root))
        })
    })
    .await
}

/// Every picture, video and audio file in this computer's media folder (see shared.rs).
#[tauri::command]
async fn media_index(folder: String) -> Result<Vec<String>, String> {
    blocking(move || shared::index_media(std::path::Path::new(&folder))).await
}

/// Copies a file into the media folder (keeping it if it's already there) and returns its new path.
#[tauri::command]
async fn media_copy_in(folder: String, path: String) -> Result<String, String> {
    blocking(move || {
        shared::copy_into_media(std::path::Path::new(&folder), std::path::Path::new(&path))
            .map(|p| p.to_string_lossy().into_owned())
    })
    .await
}

#[derive(serde::Serialize)]
struct TextFile {
    path: String,
    /// The folder it was found in, when it came from a dropped or chosen folder.
    folder: Option<String>,
}

const TEXT_EXTS: &[&str] = &["txt", "md", "text"];
/// A folder import stops here, so a mistaken pick (a whole drive) can't hang the app.
const MAX_FOLDER_FILES: usize = 2000;
const MAX_FOLDER_DEPTH: usize = 4;

/// `folder` is the path of `dir` from the folder that was picked, its name first ("Choir Songs/Hymns").
fn collect_text_files(dir: &std::path::Path, folder: &str, depth: usize, out: &mut Vec<TextFile>) {
    let Ok(rd) = std::fs::read_dir(dir) else {
        return;
    };
    let mut entries: Vec<_> = rd.flatten().map(|e| e.path()).collect();
    entries.sort();
    for p in entries {
        if out.len() >= MAX_FOLDER_FILES {
            return;
        }
        let hidden = p
            .file_name()
            .is_some_and(|n| n.to_string_lossy().starts_with('.'));
        if hidden {
            continue;
        }
        if p.is_dir() {
            if depth < MAX_FOLDER_DEPTH {
                // "/" separates folders in Sanctuary, so a name can't contain one.
                let name = p
                    .file_name()
                    .map(|n| n.to_string_lossy().replace('/', "-"))
                    .unwrap_or_default();
                collect_text_files(&p, &format!("{folder}/{name}"), depth + 1, out);
            }
        } else if p
            .extension()
            .is_some_and(|e| TEXT_EXTS.contains(&e.to_string_lossy().to_lowercase().as_str()))
        {
            out.push(TextFile {
                path: p.to_string_lossy().into_owned(),
                folder: Some(folder.to_string()),
            });
        }
    }
}

/// Text files to import: each folder among `paths` is searched (with its subfolders) for .txt/.md
/// files, each found with the name of the folder it sits in; plain files pass through.
#[tauri::command]
async fn text_files_in(paths: Vec<String>) -> Result<Vec<TextFile>, String> {
    blocking(move || {
        let mut out = Vec::new();
        for p in paths {
            let path = std::path::Path::new(&p);
            if path.is_dir() {
                let name = path
                    .file_name()
                    .map(|n| n.to_string_lossy().replace('/', "-"))
                    .unwrap_or_else(|| "Imported".into());
                collect_text_files(path, &name, 0, &mut out);
            } else {
                out.push(TextFile {
                    path: p,
                    folder: None,
                });
            }
        }
        Ok(out)
    })
    .await
}

// ---------------------------------------------------------------- Spoken Scripture

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelList {
    models: Vec<models::ModelState>,
    /// The one to offer first: Accurate (reads Indonesian verse numbers reliably).
    recommended: &'static str,
}

/// The speech models and which are on this computer.
#[tauri::command]
fn model_list(app: AppHandle) -> Result<ModelList, String> {
    Ok(ModelList {
        models: models::list(&data_dir(&app)?),
        recommended: "accurate",
    })
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct ModelProgress {
    id: String,
    done: u64,
    total: u64,
}

/// Downloads a speech model, sending `model-progress` events as it goes.
#[tauri::command]
async fn model_download(app: AppHandle, id: String) -> Result<(), String> {
    let data = data_dir(&app)?;
    blocking(move || {
        let progress = |done: u64, total: u64| {
            let _ = app.emit(
                "model-progress",
                ModelProgress {
                    id: id.clone(),
                    done,
                    total,
                },
            );
        };
        models::download(&data, &id, &progress).map(|_| ())
    })
    .await
}

#[tauri::command]
fn model_cancel() {
    models::cancel();
}

#[tauri::command]
async fn model_remove(app: AppHandle, id: String) -> Result<(), String> {
    listen::stop();
    let data = data_dir(&app)?;
    blocking(move || models::remove(&data, &id)).await
}

/// Starts listening on an input (none = the default), with a downloaded model and language ("id"/"en").
#[tauri::command]
async fn listen_start(
    app: AppHandle,
    device: Option<String>,
    model: String,
    lang: String,
    hint: String,
) -> Result<listen::Status, String> {
    let data = data_dir(&app)?;
    let path = models::installed_path(&data, &model).ok_or("NO_MODEL")?;
    let lang = if lang == "en" { "en" } else { "id" }.to_string();
    let hint: String = hint.chars().take(1000).collect();
    blocking(move || {
        listen::start(
            app,
            listen::Args {
                device,
                model: path,
                lang,
                hint,
            },
        )
    })
    .await
}

#[tauri::command]
async fn listen_stop() -> Result<(), String> {
    blocking(|| {
        listen::stop();
        Ok(())
    })
    .await
}

#[tauri::command]
fn listen_status() -> listen::Status {
    listen::status()
}

/// Which of these files exist on this computer (media named by songs from another computer).
#[tauri::command]
async fn paths_exist(paths: Vec<String>) -> Result<Vec<bool>, String> {
    blocking(move || {
        Ok(paths
            .iter()
            .map(|p| std::path::Path::new(p).is_file())
            .collect())
    })
    .await
}

#[tauri::command]
async fn audio_set_output(delay_ms: u32, volume: f32) -> Result<(), String> {
    audio::set_output(delay_ms, volume);
    Ok(())
}

#[tauri::command]
async fn audio_test_tone() -> Result<(), String> {
    audio::test_tone()
}

#[tauri::command]
async fn audio_status() -> Result<audio::Status, String> {
    blocking(audio::status).await
}

/// NDI on or off, whether NDI Tools is installed, and how many receivers are connected.
#[tauri::command]
async fn ndi_status() -> Result<senders::Status, String> {
    blocking(|| Ok(ndi::status())).await
}

/// Runs exactly these NDI senders (one per NDI output that is on); an empty list stops NDI.
#[tauri::command]
async fn ndi_set_sources(sources: Vec<senders::Spec>) -> Result<senders::Status, String> {
    blocking(move || {
        ndi::set_sources(sources)?;
        Ok(ndi::status())
    })
    .await
}

#[tauri::command]
async fn ndi_stop() -> Result<(), String> {
    blocking(|| {
        ndi::stop();
        Ok(())
    })
    .await
}

/// One RGBA picture for an NDI or OMT output, as raw bytes with `x-source` (the output id),
/// `x-width` and `x-height` headers.
#[tauri::command]
async fn ndi_frame(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let header = |key: &str| {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| format!("missing {key}"))
    };
    let dim = |key: &str| {
        header(key)?
            .parse::<u32>()
            .map_err(|_| format!("bad {key}"))
    };
    let (source, w, h) = (header("x-source")?, dim("x-width")?, dim("x-height")?);
    // OMT outputs share this command; their pictures say so with `x-transport: omt`.
    match request
        .headers()
        .get("x-transport")
        .and_then(|v| v.to_str().ok())
    {
        Some("omt") => omt::set_frame(source, w, h, bytes.clone()),
        _ => ndi::set_frame(source, w, h, bytes.clone()),
    }
}

/// Writes a Sanctuary Bundle (.snct) to `dest`; returns the files that couldn't be read.
#[tauri::command]
async fn bundle_export(
    dest: String,
    manifest: String,
    files: Vec<(String, String)>,
) -> Result<Vec<String>, String> {
    blocking(move || bundle::write(std::path::Path::new(&dest), &manifest, &files)).await
}

/// Opens a Sanctuary Bundle: its media goes into the team media folder's "Imported" (or the app's
/// media folder), in a folder of its own.
#[tauri::command]
async fn bundle_import(
    app: AppHandle,
    path: String,
    team_dir: Option<String>,
) -> Result<bundle::Opened, String> {
    let base = match team_dir.map(PathBuf::from).filter(|d| d.is_dir()) {
        Some(d) => d.join("Imported"),
        None => data_dir(&app)?.join("media"),
    };
    let stem = std::path::Path::new(&path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let stem: String = stem
        .chars()
        .map(|c| {
            if c.is_control() || "/\\:*?\"<>|".contains(c) {
                '-'
            } else {
                c
            }
        })
        .take(60)
        .collect();
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0);
    let dir = base
        .join("Bundles")
        .join(format!("{} {stamp}", stem.trim()));
    blocking(move || bundle::open(std::path::Path::new(&path), &dir)).await
}

/// Bundles opened by double-click that the operator window hasn't imported yet.
#[tauri::command]
fn take_opened_files() -> Vec<String> {
    opened::take()
}

/// Where the operator window sends network-output pictures (see frames.rs).
#[tauri::command]
async fn frame_socket() -> Result<String, String> {
    frames::url().await
}

/// OMT outputs on or off, whether the OMT libraries loaded, and how many receivers are connected.
#[tauri::command]
async fn omt_status() -> Result<senders::Status, String> {
    blocking(|| Ok(omt::status())).await
}

/// Runs exactly these OMT senders (one per OMT output that is on); an empty list stops OMT.
#[tauri::command]
async fn omt_set_sources(sources: Vec<senders::Spec>) -> Result<senders::Status, String> {
    blocking(move || {
        omt::set_sources(sources)?;
        Ok(omt::status())
    })
    .await
}

#[tauri::command]
async fn omt_stop() -> Result<(), String> {
    blocking(|| {
        omt::stop();
        Ok(())
    })
    .await
}

/// One RGBA picture for the live stream, as raw bytes with `x-width` and `x-height` headers.
#[tauri::command]
async fn stream_frame(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let dim = |key: &str| -> Result<u32, String> {
        request
            .headers()
            .get(key)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse().ok())
            .ok_or_else(|| format!("missing {key}"))
    };
    stream::set_frame(dim("x-width")?, dim("x-height")?, bytes.clone())
}

/// Starts the live stream (Preferences ▸ Streaming has the settings). Blocking work runs off the UI thread.
#[tauri::command]
async fn stream_start(args: stream::StreamArgs) -> Result<stream::StreamStatus, String> {
    tauri::async_runtime::spawn_blocking(move || stream::start(args))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn stream_stop() -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(stream::stop)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
fn stream_status(ffmpeg_path: Option<String>) -> stream::StreamStatus {
    stream::status(ffmpeg_path.as_deref())
}

/// Audio inputs, for the live stream's sound (Preferences ▸ Streaming).
#[tauri::command]
async fn audio_inputs() -> Result<Vec<audio::DeviceInfo>, String> {
    tauri::async_runtime::spawn_blocking(audio::input_devices)
        .await
        .map_err(|e| e.to_string())?
}

/// Saves raw bytes (a pasted or extracted image) into the app's media folder and returns the path.
/// The extension travels in the `x-ext` header; the bytes are the request body.
#[tauri::command]
async fn save_media(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("expected raw bytes".into());
    };
    let ext = request
        .headers()
        .get("x-ext")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("png")
        .to_ascii_lowercase();
    if !["png", "jpg", "jpeg", "gif", "bmp", "webp"].contains(&ext.as_str()) {
        return Err(format!("unsupported media type: {ext}"));
    }
    // With a team media folder, pasted and PowerPoint pictures go to its "Imported" folder so
    // other computers get them too; otherwise into the app's own folder.
    let team = request
        .headers()
        .get("x-dir")
        .and_then(|v| v.to_str().ok())
        .map(|v| PathBuf::from(percent_decode(v)))
        .filter(|d| d.is_dir());
    let dir = match team {
        Some(d) => d.join("Imported"),
        None => app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("media"),
    };
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let n = MEDIA_COUNTER.fetch_add(1, Ordering::Relaxed);
    let path = dir.join(format!("media-{stamp}-{n}.{ext}"));
    // The body is borrowed from the request, so it is copied to move it onto the blocking pool.
    let bytes = bytes.clone();
    tauri::async_runtime::spawn_blocking(move || -> Result<String, String> {
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        std::fs::write(&path, bytes).map_err(|e| e.to_string())?;
        Ok(path.to_string_lossy().into_owned())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Exports every slide of a PowerPoint deck as a picture (PowerPoint on Windows, Keynote on Mac)
/// into a new folder: the team media folder's "Imported" when `team_dir` is set, else the app's media folder.
#[tauri::command]
async fn pptx_slide_images(
    app: AppHandle,
    path: String,
    team_dir: Option<String>,
) -> Result<Vec<String>, String> {
    let base = match team_dir.map(PathBuf::from).filter(|d| d.is_dir()) {
        Some(d) => d.join("Imported"),
        None => data_dir(&app)?.join("media"),
    };
    let stamp = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let out = base.join(format!("pptx-{stamp}"));
    blocking(move || {
        let res = slides::export_pngs(std::path::Path::new(&path), &out);
        if res.is_err() {
            let _ = std::fs::remove_dir_all(&out);
        }
        res
    })
    .await
}

/// Undoes `encodeURIComponent` (headers carry only ASCII, folder names may not be).
fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%'
            && i + 2 < b.len()
            && let Ok(v) = u8::from_str_radix(&s[i + 1..i + 3], 16)
        {
            out.push(v);
            i += 3;
        } else {
            out.push(b[i]);
            i += 1;
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

fn data_dir(app: &AppHandle) -> Result<PathBuf, String> {
    app.path().app_data_dir().map_err(|e| e.to_string())
}

fn now_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Runs blocking disk work off the async runtime.
async fn blocking<T: Send + 'static>(
    f: impl FnOnce() -> Result<T, String> + Send + 'static,
) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

/// The saved library as JSON, recovered from a backup if needed. `None` on first run.
#[tauri::command]
async fn load_library(app: AppHandle) -> Result<Option<storage::Loaded>, String> {
    let dir = data_dir(&app)?;
    blocking(move || storage::read_library(&dir)).await
}

/// Saves the library. Saves carry an increasing `seq`; an older one arriving late is ignored.
#[tauri::command]
async fn save_library(app: AppHandle, json: String, seq: u64) -> Result<bool, String> {
    let dir = data_dir(&app)?;
    blocking(move || {
        let mut state = SAVE_STATE.lock().unwrap_or_else(|e| e.into_inner());
        storage::write_library(&dir, &json, seq, now_secs(), &mut state)
    })
    .await
}

/// Abbreviations of the imported Bible translations.
#[tauri::command]
async fn list_bibles(app: AppHandle) -> Result<Vec<String>, String> {
    let dir = data_dir(&app)?;
    blocking(move || Ok(storage::list_bibles(&dir))).await
}

#[tauri::command]
async fn save_bible(app: AppHandle, abbr: String, json: String) -> Result<(), String> {
    let dir = data_dir(&app)?;
    blocking(move || storage::write_bible(&dir, &abbr, &json)).await
}

#[tauri::command]
async fn read_bible(app: AppHandle, abbr: String) -> Result<String, String> {
    let dir = data_dir(&app)?;
    blocking(move || storage::read_bible(&dir, &abbr)).await
}

/// Turns on the phone remote (or switches it to a new PIN). An invalid or missing PIN gets a fresh one.
#[tauri::command]
async fn remote_start(app: AppHandle, pin: Option<String>) -> Result<remote::Info, String> {
    let pin = pin
        .filter(|p| remote::valid_pin(p))
        .unwrap_or_else(remote::new_pin);
    remote::start(app, pin).await
}

#[tauri::command]
fn remote_stop() {
    remote::stop();
}

#[tauri::command]
fn remote_status() -> Option<remote::Info> {
    remote::status()
}

/// The operator window's state for the phones. Oversized payloads are ignored.
#[tauri::command]
fn remote_publish(state: String) {
    if state.len() <= remote::MAX_STATE {
        remote::publish(state);
    }
}

/// Builds the native menu bar (File, Edit, View, Show, Display, Window). Items without a predefined role send their id to the
/// operator window as a `menu` event.
fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let mac = cfg!(target_os = "macos");
    let item =
        |id: &str, label: &str, accel: Option<&str>| -> tauri::Result<MenuItem<tauri::Wry>> {
            let mut b = MenuItemBuilder::with_id(id, label);
            if let Some(a) = accel {
                b = b.accelerator(a);
            }
            b.build(app)
        };

    let prefs = item("prefs", "Preferences…", Some("CmdOrCtrl+,"))?;

    let import = SubmenuBuilder::new(app, "Import")
        .item(&item("import_media", "Images and Videos…", None)?)
        .item(&item("import_pptx", "PowerPoint Presentation…", None)?)
        .item(&item("import_text", "Text File…", None)?)
        .item(&item("import_folder", "Folder of Text Files…", None)?)
        .item(&item("import_bible", "Bible Translation…", None)?)
        .item(&item("import_bundle", "Sanctuary Bundle…", None)?)
        .separator()
        .item(&item(
            "import_clipboard",
            "From Clipboard",
            Some("CmdOrCtrl+Shift+V"),
        )?)
        .build()?;

    let mut file = SubmenuBuilder::new(app, "File")
        .item(&item("new_song", "New Presentation", Some("CmdOrCtrl+N"))?)
        .item(&item(
            "new_section",
            "New Playlist Section",
            Some("CmdOrCtrl+Shift+N"),
        )?)
        .separator()
        .item(&import)
        .separator()
        .item(&item("close_outputs", "Close All Outputs", None)?);
    if !mac {
        file = file.separator().item(&prefs).separator().quit();
    }
    let file = file.build()?;

    // Undo/Redo go to the page so the slide editor can undo slide and format changes, not just typing.
    let edit = SubmenuBuilder::new(app, "Edit")
        .item(&item("undo", "Undo", Some("CmdOrCtrl+Z"))?)
        .item(&item("redo", "Redo", Some("CmdOrCtrl+Shift+Z"))?)
        .separator()
        .cut()
        .copy()
        .paste()
        .select_all()
        .separator()
        .item(&item(
            "edit_song",
            "Edit Presentation…",
            Some("CmdOrCtrl+E"),
        )?)
        .item(&item("remove_item", "Remove from Playlist", None)?)
        .item(&item("variables", "Playlist Variables…", None)?)
        .build()?;

    let view = SubmenuBuilder::new(app, "View")
        .item(&item("view_songs", "Songs", Some("CmdOrCtrl+1"))?)
        .item(&item("view_scripture", "Scripture", Some("CmdOrCtrl+2"))?)
        .item(&item("view_media", "Media", Some("CmdOrCtrl+3"))?)
        .separator()
        .item(&item("zoom_in", "Larger Slides", Some("CmdOrCtrl+="))?)
        .item(&item("zoom_out", "Smaller Slides", Some("CmdOrCtrl+-"))?)
        .build()?;

    let show = SubmenuBuilder::new(app, "Show")
        .item(&item("next", "Next Slide", None)?)
        .item(&item("prev", "Previous Slide", None)?)
        .separator()
        .item(&item("blackout", "Blackout", None)?)
        .item(&item("clear_text", "Clear Text", None)?)
        .item(&item("clear_all", "Clear All", None)?)
        .separator()
        .item(&item(
            "listen",
            "Listen for Scripture",
            Some("CmdOrCtrl+Shift+J"),
        )?)
        .item(&item("macros", "Macros…", None)?)
        .build()?;

    let display = SubmenuBuilder::new(app, "Display")
        .item(&item("displays", "Displays…", Some("CmdOrCtrl+Shift+D"))?)
        .item(&item("layout", "Layout…", Some("CmdOrCtrl+Shift+L"))?)
        .item(&item("inputs", "Inputs…", Some("CmdOrCtrl+Shift+I"))?)
        .item(&item("close_outputs", "Close All Outputs", None)?)
        .separator()
        .item(&item("remote", "Phone Remote…", None)?)
        .item(&item("audio_prefs", "Audio…", None)?)
        .build()?;

    let window = SubmenuBuilder::new(app, "Window")
        .minimize()
        .maximize()
        .separator()
        .close_window()
        .build()?;

    let help = SubmenuBuilder::new(app, "Help")
        .item(&item(
            "shortcuts",
            "Keyboard Shortcuts",
            Some("CmdOrCtrl+/"),
        )?)
        .separator()
        .item(&item("check_updates", "Check for Updates…", None)?)
        .build()?;

    let mut menu = MenuBuilder::new(app);
    if mac {
        let app_menu = SubmenuBuilder::new(app, "Sanctuary Deck")
            .about(None)
            .separator()
            .item(&prefs)
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .quit()
            .build()?;
        menu = menu.item(&app_menu);
    }
    menu.item(&file)
        .item(&edit)
        .item(&view)
        .item(&show)
        .item(&display)
        .item(&window)
        .item(&help)
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    // Double-clicking a bundle while Sanctuary Deck runs (Windows, Linux): the running copy imports it.
    let files = opened::from_args(std::env::args());
    if opened::hand_to_running(&files) {
        return;
    }
    opened::queue_at_launch(files);
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(update::Pending::default())
        .setup(|app| {
            let handle = app.handle();
            feeds::init(handle);
            if !cfg!(target_os = "macos") {
                opened::listen(handle.clone());
            }
            // Audio engine events go to every window (the operator plays the next track; Preferences shows the device).
            let events = handle.clone();
            audio::init(move |e| match e {
                audio::Event::Ended { channel, path } => {
                    let _ = events.emit(
                        "audio-ended",
                        serde_json::json!({ "channel": channel.name(), "path": path }),
                    );
                }
                audio::Event::DeviceLost { device } => {
                    let _ = events.emit("audio-device-lost", device);
                }
            });
            let menu = build_menu(handle)?;
            if cfg!(target_os = "macos") {
                app.set_menu(menu)?;
            } else if let Some(main) = app.get_webview_window("main") {
                main.set_menu(menu)?;
            }
            if let Some(main) = app.get_webview_window("main") {
                style_titlebar(&main);
            }
            Ok(())
        })
        .on_menu_event(|app, event| {
            let _ = app.emit_to("main", "menu", event.id().0.clone());
        })
        .on_window_event(|window, event| {
            // Closing the operator window quits the app, taking all outputs with it.
            if let WindowEvent::CloseRequested { .. } = event
                && window.label() == "main"
            {
                window.app_handle().exit(0);
            }
        })
        .invoke_handler(tauri::generate_handler![
            frame_socket,
            bundle_export,
            bundle_import,
            take_opened_files,
            update::update_check,
            update::update_install,
            stream_frame,
            stream_start,
            stream_stop,
            stream_status,
            audio_inputs,
            pptx_slide_images,
            list_monitors,
            list_outputs,
            open_output,
            close_output,
            close_output_id,
            close_all_outputs,
            open_prefs,
            open_layout,
            open_inputs,
            feeds_base,
            capture_sources,
            feed_problem,
            web_feed,
            list_fonts,
            save_media,
            load_library,
            save_library,
            list_bibles,
            save_bible,
            read_bible,
            remote_start,
            remote_stop,
            remote_status,
            remote_publish,
            ndi_status,
            ndi_set_sources,
            ndi_stop,
            ndi_frame,
            omt_status,
            omt_set_sources,
            omt_stop,
            audio_devices,
            audio_set_device,
            audio_play,
            audio_control,
            shared_open,
            shared_close,
            shared_write,
            shared_delete,
            shared_resolve,
            paths_exist,
            text_files_in,
            model_list,
            model_download,
            model_cancel,
            model_remove,
            listen_start,
            listen_stop,
            listen_status,
            media_index,
            media_copy_in,
            audio_set_output,
            audio_test_tone,
            audio_status
        ])
        .build(tauri::generate_context!())
        .expect("error while running Sanctuary Deck")
        .run(|_app, _event| {
            // macOS: a double-clicked bundle (also the one that started the app).
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = _event {
                let paths = urls
                    .iter()
                    .filter_map(|u| u.to_file_path().ok())
                    .map(|p| p.to_string_lossy().into_owned())
                    .collect();
                opened::add(_app, paths);
            }
        });
}

#[cfg(test)]
mod tests {
    #[test]
    fn finds_text_files_with_their_folder() {
        let root =
            std::env::temp_dir().join(format!("sanctuary-folder-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("Hymns")).unwrap();
        std::fs::write(root.join("Welcome.txt"), "a").unwrap();
        std::fs::write(root.join("notes.pdf"), "a").unwrap();
        std::fs::write(root.join(".hidden.txt"), "a").unwrap();
        std::fs::write(root.join("Hymns").join("Amazing Grace.TXT"), "a").unwrap();
        let mut out = Vec::new();
        let top = root.file_name().unwrap().to_string_lossy().into_owned();
        super::collect_text_files(&root, &top, 0, &mut out);
        let got: Vec<(String, Option<String>)> = out
            .iter()
            .map(|f| {
                let name = std::path::Path::new(&f.path)
                    .file_name()
                    .unwrap()
                    .to_string_lossy()
                    .into_owned();
                (name, f.folder.clone())
            })
            .collect();
        assert_eq!(
            got,
            vec![
                (
                    "Amazing Grace.TXT".to_string(),
                    Some(format!("{top}/Hymns"))
                ),
                ("Welcome.txt".to_string(), Some(top)),
            ]
        );
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn percent_decoding_restores_folder_names() {
        assert_eq!(
            super::percent_decode("%2FUsers%2Fdani%2FGoogle%20Drive%2FM%C3%BAsica"),
            "/Users/dani/Google Drive/Música"
        );
        assert_eq!(super::percent_decode("a%2"), "a%2");
    }

    use super::parse_output_label;

    #[test]
    fn parses_valid_label() {
        assert_eq!(
            parse_output_label("output-2-stage-7"),
            Some((2, "stage".to_string(), None))
        );
    }

    #[test]
    fn parses_output_id_with_dashes() {
        assert_eq!(
            parse_output_label("output-1-audience-3-6f1c2a9e-0b7d-4c1e-9a3f-1234567890ab"),
            Some((
                1,
                "audience".to_string(),
                Some("6f1c2a9e-0b7d-4c1e-9a3f-1234567890ab".to_string())
            ))
        );
    }

    #[test]
    fn output_ids_are_checked() {
        assert!(super::clean_output_id("6f1c2a9e-0b7d").is_some());
        assert!(super::clean_output_id("../x").is_none());
        assert!(super::clean_output_id("a&b=c").is_none());
        assert!(super::clean_output_id("").is_none());
    }

    #[test]
    fn rejects_other_windows() {
        assert_eq!(parse_output_label("main"), None);
        assert_eq!(parse_output_label("prefs"), None);
        assert_eq!(parse_output_label("outputs-1-stage-0"), None);
    }

    #[test]
    fn rejects_non_numeric_monitor() {
        assert_eq!(parse_output_label("output-x-stage-0"), None);
    }

    #[test]
    fn rejects_missing_role() {
        assert_eq!(parse_output_label("output-1"), None);
    }
}
