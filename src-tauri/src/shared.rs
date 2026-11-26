//! A library folder shared between computers by a sync app (Google Drive for Desktop, Dropbox,
//! OneDrive, a network share). Stagecast only reads and writes files here; the sync app moves them.
//!
//! Layout (format 1):
//! ```text
//! stagecast-library.json     {"format": 1}
//! songs/<id>.json            one presentation
//! services/<id>.json         one running order
//! look.json                  {"theme", "presets"}
//! trash/<kind>-<id>-<secs>.json
//! ```
//! Only `<id>.json` is an item's real file. Any other JSON file next to it that names the same id
//! is a conflict copy, whoever made it (a sync app, or Stagecast refusing to overwrite).
//!
//! No lost edits: every write carries the hash of the version the edit started from. If the file
//! on disk has changed since, it isn't overwritten; ours is saved as a conflict copy instead.

use std::collections::HashMap;
use std::fs;
use std::hash::{DefaultHasher, Hash, Hasher};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use notify_debouncer_full::notify::RecursiveMode;
use notify_debouncer_full::{DebounceEventResult, new_debouncer};
use serde::Serialize;
use serde_json::Value;

use crate::storage::write_atomic;

pub const FORMAT: u64 = 1;
const MARKER: &str = "stagecast-library.json";
const LOOK: &str = "look.json";
const TRASH: &str = "trash";

/// What a file in the shared folder holds.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Kind {
    Song,
    Service,
    Look,
}

impl Kind {
    pub fn parse(s: &str) -> Result<Kind, String> {
        match s {
            "song" => Ok(Kind::Song),
            "service" => Ok(Kind::Service),
            "look" => Ok(Kind::Look),
            _ => Err(format!("unknown library item kind: {s}")),
        }
    }
    pub fn name(self) -> &'static str {
        match self {
            Kind::Song => "song",
            Kind::Service => "service",
            Kind::Look => "look",
        }
    }
    fn dir(self) -> Option<&'static str> {
        match self {
            Kind::Song => Some("songs"),
            Kind::Service => Some("services"),
            Kind::Look => None,
        }
    }
}

/// Known content hashes by path relative to the folder: what this computer last read or wrote.
pub type Known = HashMap<String, String>;

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ItemFile {
    pub kind: &'static str,
    pub id: String,
    pub json: String,
    pub hash: String,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ConflictFile {
    pub kind: &'static str,
    pub id: String,
    /// File name inside the kind's folder (or the library folder for the look).
    pub file: String,
    pub json: String,
    pub modified_secs: u64,
}

#[derive(Clone, Debug, Default, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub items: Vec<ItemFile>,
    pub conflicts: Vec<ConflictFile>,
}

#[derive(Clone, Debug, Serialize, PartialEq)]
#[serde(tag = "result", rename_all = "camelCase")]
pub enum WriteResult {
    /// Saved (or, for a delete, moved to the trash). `hash` is the new content hash ("" after a delete).
    #[serde(rename_all = "camelCase")]
    Written { hash: String },
    /// Someone else changed the file first. Ours was saved as `copy_file` ("" for a refused
    /// delete); theirs is returned (`None` if they deleted it).
    #[serde(rename_all = "camelCase")]
    Conflict {
        theirs_json: Option<String>,
        theirs_hash: Option<String>,
        copy_file: String,
    },
}

/// How to settle a conflict copy.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Resolve {
    /// The copy's version becomes the item.
    UseCopy,
    /// The item stays as it is; the copy is removed.
    KeepItem,
    /// The copy becomes a separate item (new id, "(copy)" added to its name).
    KeepBoth,
}

impl Resolve {
    pub fn parse(s: &str) -> Result<Resolve, String> {
        match s {
            "useCopy" => Ok(Resolve::UseCopy),
            "keepItem" => Ok(Resolve::KeepItem),
            "keepBoth" => Ok(Resolve::KeepBoth),
            _ => Err(format!("unknown conflict choice: {s}")),
        }
    }
}

/// A change another computer made, reported by the watcher.
#[derive(Clone, Debug, PartialEq)]
pub enum Change {
    Item(ItemFile),
    Removed { kind: Kind, id: String },
    Conflicts(Vec<ConflictFile>),
    Offline,
    Online,
}

pub fn hash(bytes: &[u8]) -> String {
    let mut h = DefaultHasher::new();
    bytes.hash(&mut h);
    format!("{:016x}", h.finish())
}

/// Ids become file names, so only plain ones are allowed (no path tricks from a crafted file).
pub fn valid_id(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-')
}

fn now_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// This computer's name, made safe for a file name.
pub fn machine_name() -> String {
    let raw = std::env::var("COMPUTERNAME")
        .ok()
        .or_else(|| {
            std::process::Command::new("scutil")
                .args(["--get", "ComputerName"])
                .output()
                .ok()
                .and_then(|o| String::from_utf8(o.stdout).ok())
        })
        .or_else(|| std::env::var("HOSTNAME").ok())
        .unwrap_or_default();
    let clean: String = raw
        .trim()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() { c } else { '-' })
        .take(24)
        .collect();
    if clean.trim_matches('-').is_empty() {
        "computer".into()
    } else {
        clean
    }
}

/// Path of an item's real file, relative to the folder.
fn rel_path(kind: Kind, id: &str) -> Result<String, String> {
    match kind.dir() {
        Some(dir) if valid_id(id) => Ok(format!("{dir}/{id}.json")),
        Some(_) => Err(format!("not a valid item id: {id}")),
        None => Ok(LOOK.into()),
    }
}

fn kind_dir(root: &Path, kind: Kind) -> PathBuf {
    kind.dir()
        .map(|d| root.join(d))
        .unwrap_or_else(|| root.to_path_buf())
}

/// Files a sync app or the OS leaves around that are never library items.
fn ignored(name: &str) -> bool {
    name.starts_with('.')
        || name.starts_with("~$")
        || name.ends_with(".tmp")
        || name.eq_ignore_ascii_case("desktop.ini")
        || !name.ends_with(".json")
}

/// Pretty-printed so people and sync apps can compare versions.
fn pretty(json: &str) -> Result<String, String> {
    let v: Value = serde_json::from_str(json).map_err(|e| format!("not valid JSON: {e}"))?;
    serde_json::to_string_pretty(&v).map_err(|e| e.to_string())
}

fn modified_secs(path: &Path) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// The id a file says it holds (the look has none and is always "look").
fn id_in(kind: Kind, json: &str) -> Option<String> {
    let v: Value = serde_json::from_str(json).ok()?;
    if kind == Kind::Look {
        return Some("look".into());
    }
    let id = v.get("id")?.as_str()?;
    valid_id(id).then(|| id.to_string())
}

/// Creates the folder layout if it's new; refuses a library from a newer Stagecast.
fn prepare(root: &Path) -> Result<(), String> {
    if !root.is_dir() {
        return Err(format!(
            "the shared folder isn't available: {}",
            root.display()
        ));
    }
    let marker = root.join(MARKER);
    if let Ok(text) = fs::read_to_string(&marker) {
        let format = serde_json::from_str::<Value>(&text)
            .ok()
            .and_then(|v| v.get("format").and_then(Value::as_u64))
            .unwrap_or(FORMAT);
        if format > FORMAT {
            return Err(format!(
                "this folder has a library from a newer Sanctuary Deck (format {format}); update Sanctuary Deck to use it"
            ));
        }
    } else {
        write_atomic(&marker, &format!("{{\n  \"format\": {FORMAT}\n}}"))?;
    }
    for dir in ["songs", "services", TRASH] {
        fs::create_dir_all(root.join(dir)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

fn file_names(dir: &Path) -> Vec<String> {
    fs::read_dir(dir)
        .map(|it| {
            it.filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .collect()
        })
        .unwrap_or_default()
}

/// Reads one kind's items and conflict copies.
fn scan_kind(root: &Path, kind: Kind, known: &mut Known, snap: &mut Snapshot) {
    let dir = kind_dir(root, kind);
    let names: Vec<String> = file_names(&dir)
        .into_iter()
        .filter(|n| kind != Kind::Look || (n.starts_with("look") && n != MARKER))
        .collect();
    for name in names {
        if ignored(&name) {
            continue;
        }
        let path = dir.join(&name);
        // A file a sync app is still downloading may not read yet; the watcher brings it back.
        let Ok(json) = fs::read_to_string(&path) else {
            continue;
        };
        let Some(id) = id_in(kind, &json) else {
            continue;
        };
        let real = match kind {
            Kind::Look => name == LOOK,
            _ => name == format!("{id}.json"),
        };
        if real {
            let h = hash(json.as_bytes());
            if let Ok(rel) = rel_path(kind, &id) {
                known.insert(rel, h.clone());
            }
            snap.items.push(ItemFile {
                kind: kind.name(),
                id,
                json,
                hash: h,
            });
        } else {
            snap.conflicts.push(ConflictFile {
                kind: kind.name(),
                id,
                file: name,
                json,
                modified_secs: modified_secs(&path),
            });
        }
    }
}

/// Opens the folder: sets it up if it's empty, then reads every item and conflict copy.
pub fn open(root: &Path, known: &mut Known) -> Result<Snapshot, String> {
    prepare(root)?;
    known.clear();
    let mut snap = Snapshot::default();
    for kind in [Kind::Song, Kind::Service, Kind::Look] {
        scan_kind(root, kind, known, &mut snap);
    }
    snap.items
        .sort_by(|a, b| (a.kind, &a.id).cmp(&(b.kind, &b.id)));
    snap.conflicts
        .sort_by(|a, b| (a.kind, &a.file).cmp(&(b.kind, &b.file)));
    Ok(snap)
}

/// Conflict copies only (after a change).
pub fn conflicts(root: &Path) -> Vec<ConflictFile> {
    let mut snap = Snapshot::default();
    let mut scratch = Known::new();
    for kind in [Kind::Song, Kind::Service, Kind::Look] {
        scan_kind(root, kind, &mut scratch, &mut snap);
    }
    snap.conflicts
        .sort_by(|a, b| (a.kind, &a.file).cmp(&(b.kind, &b.file)));
    snap.conflicts
}

/// The current hash and text of an item's file, `None` if it can't be read.
fn current(root: &Path, rel: &str) -> Option<(String, String)> {
    let json = fs::read_to_string(root.join(rel)).ok()?;
    Some((hash(json.as_bytes()), json))
}

/// Saves our version beside the real file instead of overwriting someone else's change.
fn save_copy(
    root: &Path,
    kind: Kind,
    id: &str,
    json: &str,
    machine: &str,
) -> Result<String, String> {
    let stem = if kind == Kind::Look { "look" } else { id };
    let name = format!("{stem}.conflict-{machine}-{}.json", now_secs());
    write_atomic(&kind_dir(root, kind).join(&name), json)?;
    Ok(name)
}

/// Writes an item, unless its file changed since the version `base` (see the module notes).
pub fn write(
    root: &Path,
    known: &mut Known,
    kind: Kind,
    id: &str,
    json: &str,
    base: Option<&str>,
    machine: &str,
) -> Result<WriteResult, String> {
    let rel = rel_path(kind, id)?;
    let text = pretty(json)?;
    if kind != Kind::Look && id_in(kind, &text).as_deref() != Some(id) {
        return Err(format!("the item's id doesn't match its file name: {id}"));
    }
    prepare(root)?;
    let now = current(root, &rel);
    let ok = match (&now, base) {
        (None, _) => true,
        (Some((h, _)), Some(b)) => h == b,
        // A file this computer has never seen: writing would overwrite someone's new item.
        (Some((h, _)), None) => known.get(&rel) == Some(h),
    };
    if !ok {
        let copy_file = save_copy(root, kind, id, &text, machine)?;
        let (theirs_hash, theirs_json) = match now {
            Some((h, j)) => {
                known.insert(rel, h.clone());
                (Some(h), Some(j))
            }
            None => (None, None),
        };
        return Ok(WriteResult::Conflict {
            theirs_json,
            theirs_hash,
            copy_file,
        });
    }
    write_atomic(&root.join(&rel), &text)?;
    let h = hash(text.as_bytes());
    known.insert(rel, h.clone());
    Ok(WriteResult::Written { hash: h })
}

/// Moves an item to the trash, unless it changed since `base` (then nothing moves).
pub fn delete(
    root: &Path,
    known: &mut Known,
    kind: Kind,
    id: &str,
    base: Option<&str>,
) -> Result<WriteResult, String> {
    let rel = rel_path(kind, id)?;
    let Some((h, json)) = current(root, &rel) else {
        known.remove(&rel);
        return Ok(WriteResult::Written {
            hash: String::new(),
        });
    };
    if base.is_some_and(|b| b != h) {
        known.insert(rel, h.clone());
        return Ok(WriteResult::Conflict {
            theirs_json: Some(json),
            theirs_hash: Some(h),
            copy_file: String::new(),
        });
    }
    let trash = root.join(TRASH);
    fs::create_dir_all(&trash).map_err(|e| e.to_string())?;
    let dest = trash.join(format!("{}-{id}-{}.json", kind.name(), now_secs()));
    fs::rename(root.join(&rel), &dest).map_err(|e| e.to_string())?;
    known.remove(&rel);
    Ok(WriteResult::Written {
        hash: String::new(),
    })
}

/// Settles a conflict copy. `new_id` is used by KeepBoth for the separate item.
pub fn resolve(
    root: &Path,
    known: &mut Known,
    kind: Kind,
    file: &str,
    choice: Resolve,
    new_id: Option<&str>,
) -> Result<(), String> {
    if file.contains('/') || file.contains('\\') || ignored(file) {
        return Err(format!("not a conflict file: {file}"));
    }
    let copy = kind_dir(root, kind).join(file);
    let json = fs::read_to_string(&copy).map_err(|e| format!("could not read {file}: {e}"))?;
    let id = id_in(kind, &json).ok_or_else(|| format!("{file} isn't a library item"))?;
    let rel = rel_path(kind, &id)?;
    if root.join(&rel) == copy {
        return Err(format!("{file} is the item itself, not a copy"));
    }
    match choice {
        Resolve::KeepItem => {}
        Resolve::UseCopy => {
            let text = pretty(&json)?;
            write_atomic(&root.join(&rel), &text)?;
            known.insert(rel, hash(text.as_bytes()));
        }
        Resolve::KeepBoth => {
            if kind == Kind::Look {
                return Err("the look can't be kept twice; choose one".into());
            }
            let new_id = new_id.filter(|n| valid_id(n)).ok_or("a new id is needed")?;
            let mut v: Value = serde_json::from_str(&json).map_err(|e| e.to_string())?;
            v["id"] = Value::String(new_id.to_string());
            let field = if kind == Kind::Song { "title" } else { "name" };
            let name = v
                .get(field)
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string();
            v[field] = Value::String(format!("{name} (copy)"));
            let text = serde_json::to_string_pretty(&v).map_err(|e| e.to_string())?;
            let new_rel = rel_path(kind, new_id)?;
            write_atomic(&root.join(&new_rel), &text)?;
            known.insert(new_rel, hash(text.as_bytes()));
        }
    }
    fs::remove_file(&copy).map_err(|e| e.to_string())
}

/// What a changed path means, compared with what this computer knows. `None` = nothing new for an
/// item (our own write, a temp file, a conflict copy, or something that isn't a library item).
pub fn change_at(root: &Path, known: &mut Known, path: &Path) -> Option<Change> {
    let rel = path.strip_prefix(root).ok()?;
    let parts: Vec<String> = rel
        .iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect();
    let (kind, name) = match parts.as_slice() {
        [dir, name] if dir == "songs" => (Kind::Song, name.clone()),
        [dir, name] if dir == "services" => (Kind::Service, name.clone()),
        [name] if name == LOOK => (Kind::Look, name.clone()),
        _ => return None,
    };
    if ignored(&name) {
        return None;
    }
    let id = match kind {
        Kind::Look => "look".to_string(),
        _ => name.strip_suffix(".json")?.to_string(),
    };
    if kind != Kind::Look && !valid_id(&id) {
        return None;
    }
    let rel = rel_path(kind, &id).ok()?;
    match current(root, &rel) {
        Some((h, json)) => {
            if known.get(&rel) == Some(&h) || id_in(kind, &json).as_deref() != Some(id.as_str()) {
                return None;
            }
            known.insert(rel, h.clone());
            Some(Change::Item(ItemFile {
                kind: kind.name(),
                id,
                json,
                hash: h,
            }))
        }
        None => {
            // A file that can't be read right now isn't necessarily gone.
            if root.join(&rel).exists() || known.remove(&rel).is_none() {
                return None;
            }
            Some(Change::Removed { kind, id })
        }
    }
}

/// True for a path that could be a conflict copy (so the conflict list should be re-read).
fn maybe_copy(root: &Path, path: &Path) -> bool {
    let Ok(rel) = path.strip_prefix(root) else {
        return false;
    };
    let name = rel
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    if ignored(&name) {
        return false;
    }
    let parent = rel
        .parent()
        .map(|p| p.to_string_lossy().into_owned())
        .unwrap_or_default();
    match parent.as_str() {
        "songs" | "services" => !valid_id(name.trim_end_matches(".json")),
        "" => name.starts_with("look") && name != LOOK,
        _ => false,
    }
}

// ---------------------------------------------------------------- team media folder

// Big files (pictures, videos, audio) never go through the shared library: each computer names a
// media folder (usually the team's "Stagecast Media" folder in Google Drive) and the sync app
// moves the files. Shared songs find a file there by its name when their path isn't on this computer.

const MEDIA_EXT: [&str; 16] = [
    "png", "jpg", "jpeg", "webp", "gif", "bmp", "mp4", "webm", "mov", "m4v", "mp3", "m4a", "aac",
    "wav", "flac", "ogg",
];
/// Enough for a large church's backgrounds without crawling a whole drive by mistake.
const MEDIA_MAX_DEPTH: usize = 4;
const MEDIA_MAX_FILES: usize = 20_000;

fn is_media(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| MEDIA_EXT.contains(&e.to_ascii_lowercase().as_str()))
}

/// Every picture, video and audio file in the media folder (subfolders included), as full paths.
pub fn index_media(root: &Path) -> Result<Vec<String>, String> {
    if !root.is_dir() {
        return Err(format!(
            "the media folder isn't available: {}",
            root.display()
        ));
    }
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    while let Some((dir, depth)) = stack.pop() {
        let Ok(entries) = fs::read_dir(&dir) else {
            continue;
        };
        for e in entries.flatten() {
            let name = e.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || name.ends_with(".tmp") {
                continue;
            }
            let path = e.path();
            if path.is_dir() {
                if depth < MEDIA_MAX_DEPTH {
                    stack.push((path, depth + 1));
                }
            } else if is_media(&path) {
                out.push(path.to_string_lossy().into_owned());
                if out.len() >= MEDIA_MAX_FILES {
                    return Ok(out);
                }
            }
        }
    }
    out.sort();
    Ok(out)
}

/// Copies a file into the media folder and returns where it is now. A file already inside the
/// folder stays where it is; the same file copied before is reused (same name and size); a
/// different file with the same name gets " (2)", " (3)"… so nothing is overwritten.
pub fn copy_into_media(root: &Path, src: &Path) -> Result<PathBuf, String> {
    if !root.is_dir() {
        return Err(format!(
            "the media folder isn't available: {}",
            root.display()
        ));
    }
    let src_full = src
        .canonicalize()
        .map_err(|e| format!("{}: {e}", src.display()))?;
    let root_full = root.canonicalize().map_err(|e| e.to_string())?;
    if src_full.starts_with(&root_full) {
        return Ok(src_full);
    }
    if !is_media(&src_full) {
        return Err(format!(
            "not a picture, video or audio file: {}",
            src.display()
        ));
    }
    let size = fs::metadata(&src_full).map_err(|e| e.to_string())?.len();
    let name = src_full
        .file_name()
        .ok_or("the file has no name")?
        .to_string_lossy()
        .into_owned();
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) => (s.to_string(), format!(".{e}")),
        None => (name.clone(), String::new()),
    };
    for n in 1..1000 {
        let candidate = if n == 1 {
            root_full.join(&name)
        } else {
            root_full.join(format!("{stem} ({n}){ext}"))
        };
        match fs::metadata(&candidate) {
            Ok(m) if m.len() == size => return Ok(candidate),
            Ok(_) => continue,
            Err(_) => {
                // Copy beside it first so a half-copied video never has the real name.
                let tmp = candidate.with_extension("copying.tmp");
                fs::copy(&src_full, &tmp).map_err(|e| format!("could not copy {name}: {e}"))?;
                fs::rename(&tmp, &candidate).map_err(|e| e.to_string())?;
                return Ok(candidate);
            }
        }
    }
    Err(format!("too many files named {name} in the media folder"))
}

/// Keeps the watcher alive; dropping it stops watching.
pub struct Watch {
    _debouncer: Box<dyn std::any::Any + Send>,
    stop: Arc<AtomicBool>,
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

/// Watches the folder and reports other computers' changes (and the folder going away and back).
pub fn watch(
    root: PathBuf,
    known: Arc<Mutex<Known>>,
    on_change: impl Fn(Change) + Send + Sync + 'static,
) -> Result<Watch, String> {
    let on_change = Arc::new(on_change);
    let (root2, report) = (root.clone(), on_change.clone());
    let mut debouncer = new_debouncer(
        Duration::from_millis(500),
        None,
        move |res: DebounceEventResult| {
            let Ok(events) = res else { return };
            let mut paths: Vec<PathBuf> = events.iter().flat_map(|e| e.paths.clone()).collect();
            paths.sort();
            paths.dedup();
            let mut copies = false;
            for p in &paths {
                copies |= maybe_copy(&root2, p);
                let change = {
                    let mut k = known.lock().unwrap_or_else(|e| e.into_inner());
                    change_at(&root2, &mut k, p)
                };
                if let Some(c) = change {
                    report(c);
                }
            }
            if copies {
                report(Change::Conflicts(conflicts(&root2)));
            }
        },
    )
    .map_err(|e| format!("could not watch the shared folder: {e}"))?;
    debouncer
        .watch(&root, RecursiveMode::Recursive)
        .map_err(|e| format!("could not watch the shared folder: {e}"))?;

    // The folder can vanish (Drive quit, network share gone): check every few seconds and say
    // when it comes back, so the page can read it again.
    let stop = Arc::new(AtomicBool::new(false));
    let stop2 = stop.clone();
    std::thread::Builder::new()
        .name("stagecast-shared-check".into())
        .spawn(move || {
            let mut online = true;
            while !stop2.load(Ordering::Relaxed) {
                std::thread::sleep(Duration::from_secs(5));
                let here = root.join(MARKER).exists();
                if here != online && !stop2.load(Ordering::Relaxed) {
                    online = here;
                    on_change(if here {
                        Change::Online
                    } else {
                        Change::Offline
                    });
                }
            }
        })
        .map_err(|e| e.to_string())?;
    Ok(Watch {
        _debouncer: Box::new(debouncer),
        stop,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let p = std::env::temp_dir()
                .join(format!("stagecast-shared-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(&p).unwrap();
            Self(p.canonicalize().unwrap())
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    const SONG: &str = r#"{"id":"a1","title":"Amazing Grace","slides":[]}"#;

    fn write_song(t: &TempDir, k: &mut Known, json: &str, base: Option<&str>) -> WriteResult {
        write(&t.0, k, Kind::Song, "a1", json, base, "test").unwrap()
    }

    fn hash_of(r: &WriteResult) -> String {
        match r {
            WriteResult::Written { hash } => hash.clone(),
            other => panic!("expected Written, got {other:?}"),
        }
    }

    #[test]
    fn opening_an_empty_folder_sets_it_up() {
        let t = TempDir::new("empty");
        let snap = open(&t.0, &mut Known::new()).unwrap();
        assert_eq!(snap, Snapshot::default());
        assert!(t.0.join(MARKER).exists());
        assert!(t.0.join("songs").is_dir() && t.0.join("services").is_dir());
    }

    #[test]
    fn a_newer_format_is_refused() {
        let t = TempDir::new("newer");
        fs::write(t.0.join(MARKER), r#"{"format": 2}"#).unwrap();
        assert!(
            open(&t.0, &mut Known::new())
                .unwrap_err()
                .contains("newer Sanctuary Deck")
        );
    }

    #[test]
    fn reads_items_and_conflict_copies() {
        let t = TempDir::new("read");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        fs::write(t.0.join("songs/a1.json"), SONG).unwrap();
        fs::write(t.0.join("songs/a1 (1).json"), SONG).unwrap();
        fs::write(t.0.join("songs/broken.json"), "{not json").unwrap();
        fs::write(t.0.join("songs/a1.json.tmp"), SONG).unwrap();
        fs::write(t.0.join(LOOK), r#"{"theme":{},"presets":[]}"#).unwrap();
        let snap = open(&t.0, &mut k).unwrap();
        assert_eq!(snap.items.len(), 2);
        assert!(snap.items.iter().any(|i| i.kind == "song" && i.id == "a1"));
        assert!(snap.items.iter().any(|i| i.kind == "look"));
        assert_eq!(snap.conflicts.len(), 1);
        assert_eq!(snap.conflicts[0].file, "a1 (1).json");
        assert_eq!(snap.conflicts[0].id, "a1");
    }

    #[test]
    fn writes_new_then_matching_base_then_refuses_a_stale_base() {
        let t = TempDir::new("write");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        let h1 = hash_of(&write_song(&t, &mut k, SONG, None));
        let edited = r#"{"id":"a1","title":"Amazing Grace (v2)","slides":[]}"#;
        let h2 = hash_of(&write_song(&t, &mut k, edited, Some(&h1)));
        assert_ne!(h1, h2);
        // Someone else's save based on the first version must not overwrite v2.
        let stale = r#"{"id":"a1","title":"Amazing Grace (theirs)","slides":[]}"#;
        match write_song(&t, &mut k, stale, Some(&h1)) {
            WriteResult::Conflict {
                theirs_json,
                theirs_hash,
                copy_file,
            } => {
                assert!(theirs_json.unwrap().contains("(v2)"));
                assert_eq!(theirs_hash.as_deref(), Some(h2.as_str()));
                assert!(copy_file.starts_with("a1.conflict-test-"));
                let copy = fs::read_to_string(t.0.join("songs").join(copy_file)).unwrap();
                assert!(copy.contains("(theirs)"));
            }
            other => panic!("expected a conflict, got {other:?}"),
        }
        assert!(
            fs::read_to_string(t.0.join("songs/a1.json"))
                .unwrap()
                .contains("(v2)")
        );
    }

    #[test]
    fn an_unknown_existing_file_is_not_overwritten_without_a_base() {
        let t = TempDir::new("unknown");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        fs::write(t.0.join("songs/a1.json"), SONG).unwrap();
        assert!(matches!(
            write_song(&t, &mut k, SONG, None),
            WriteResult::Conflict { .. }
        ));
    }

    #[test]
    fn rejects_unsafe_ids_and_mismatched_ids() {
        let t = TempDir::new("unsafe");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        assert!(write(&t.0, &mut k, Kind::Song, "../evil", SONG, None, "t").is_err());
        assert!(write(&t.0, &mut k, Kind::Song, "b2", SONG, None, "t").is_err());
        assert!(!valid_id("a/b") && !valid_id("") && valid_id("3f2a-9c"));
    }

    #[test]
    fn delete_moves_to_trash_unless_changed() {
        let t = TempDir::new("delete");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        let h1 = hash_of(&write_song(&t, &mut k, SONG, None));
        assert!(matches!(
            delete(&t.0, &mut k, Kind::Song, "a1", Some("0000")).unwrap(),
            WriteResult::Conflict { .. }
        ));
        assert!(t.0.join("songs/a1.json").exists());
        delete(&t.0, &mut k, Kind::Song, "a1", Some(&h1)).unwrap();
        assert!(!t.0.join("songs/a1.json").exists());
        assert_eq!(fs::read_dir(t.0.join(TRASH)).unwrap().count(), 1);
    }

    #[test]
    fn each_resolve_choice() {
        let t = TempDir::new("resolve");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        let copy = r#"{"id":"a1","title":"Other","slides":[]}"#;
        write_song(&t, &mut k, SONG, None);
        let song_file = || fs::read_to_string(t.0.join("songs/a1.json")).unwrap();

        fs::write(t.0.join("songs/a1 (1).json"), copy).unwrap();
        resolve(
            &t.0,
            &mut k,
            Kind::Song,
            "a1 (1).json",
            Resolve::KeepItem,
            None,
        )
        .unwrap();
        assert!(!t.0.join("songs/a1 (1).json").exists());
        assert!(song_file().contains("Amazing"));

        fs::write(t.0.join("songs/a1 (1).json"), copy).unwrap();
        resolve(
            &t.0,
            &mut k,
            Kind::Song,
            "a1 (1).json",
            Resolve::UseCopy,
            None,
        )
        .unwrap();
        assert!(song_file().contains("Other"));

        fs::write(t.0.join("songs/a1 (1).json"), SONG).unwrap();
        resolve(
            &t.0,
            &mut k,
            Kind::Song,
            "a1 (1).json",
            Resolve::KeepBoth,
            Some("b2"),
        )
        .unwrap();
        let both = fs::read_to_string(t.0.join("songs/b2.json")).unwrap();
        assert!(both.contains("Amazing Grace (copy)") && both.contains("\"b2\""));
        assert!(
            resolve(
                &t.0,
                &mut k,
                Kind::Song,
                "../a1.json",
                Resolve::KeepItem,
                None
            )
            .is_err()
        );
        assert!(resolve(&t.0, &mut k, Kind::Song, "a1.json", Resolve::KeepItem, None).is_err());
    }

    #[test]
    fn changes_report_others_edits_but_not_our_own() {
        let t = TempDir::new("change");
        let mut k = Known::new();
        open(&t.0, &mut k).unwrap();
        write_song(&t, &mut k, SONG, None);
        let path = t.0.join("songs/a1.json");
        assert_eq!(change_at(&t.0, &mut k, &path), None);
        fs::write(
            &path,
            r#"{"id":"a1","title":"Edited elsewhere","slides":[]}"#,
        )
        .unwrap();
        match change_at(&t.0, &mut k, &path) {
            Some(Change::Item(item)) => assert!(item.json.contains("Edited elsewhere")),
            other => panic!("expected an item change, got {other:?}"),
        }
        fs::remove_file(&path).unwrap();
        assert_eq!(
            change_at(&t.0, &mut k, &path),
            Some(Change::Removed {
                kind: Kind::Song,
                id: "a1".into()
            })
        );
        assert_eq!(
            change_at(&t.0, &mut k, &t.0.join("songs/a1 (1).json")),
            None
        );
        assert!(maybe_copy(&t.0, &t.0.join("songs/a1 (1).json")));
        assert!(!maybe_copy(&t.0, &t.0.join("songs/a1.json")));
    }

    #[test]
    fn media_folder_lists_media_and_copies_without_overwriting() {
        let t = TempDir::new("media");
        let team = t.0.join("Stagecast Media");
        fs::create_dir_all(team.join("Backgrounds")).unwrap();
        fs::write(team.join("Backgrounds/hills.jpg"), b"jpg").unwrap();
        fs::write(team.join("notes.txt"), b"x").unwrap();
        let listed = index_media(&team).unwrap();
        assert_eq!(listed.len(), 1);
        assert!(listed[0].ends_with("hills.jpg"));

        let elsewhere = t.0.join("Downloads");
        fs::create_dir_all(&elsewhere).unwrap();
        fs::write(elsewhere.join("bg.mp4"), b"video-1").unwrap();
        let first = copy_into_media(&team, &elsewhere.join("bg.mp4")).unwrap();
        assert!(first.ends_with("bg.mp4"));
        // The same file again is reused, not copied twice.
        assert_eq!(
            copy_into_media(&team, &elsewhere.join("bg.mp4")).unwrap(),
            first
        );
        // A different file with the same name doesn't overwrite it.
        fs::write(elsewhere.join("bg.mp4"), b"another video").unwrap();
        let second = copy_into_media(&team, &elsewhere.join("bg.mp4")).unwrap();
        assert!(second.ends_with("bg (2).mp4"));
        assert_eq!(fs::read(&first).unwrap(), b"video-1");
        // A file already in the folder stays put.
        let inside = team.join("Backgrounds/hills.jpg");
        assert_eq!(
            copy_into_media(&team, &inside).unwrap(),
            inside.canonicalize().unwrap()
        );
        assert!(copy_into_media(&team, &team.join("notes.txt")).is_ok());
        fs::write(elsewhere.join("notes.txt"), b"x").unwrap();
        assert!(copy_into_media(&team, &elsewhere.join("notes.txt")).is_err());
    }

    #[test]
    fn the_watcher_reports_a_file_written_by_someone_else() {
        let t = TempDir::new("watch");
        let known = Arc::new(Mutex::new(Known::new()));
        open(&t.0, &mut known.lock().unwrap()).unwrap();
        let (tx, rx) = std::sync::mpsc::channel();
        let tx = Mutex::new(tx);
        let _w = watch(t.0.clone(), known, move |c| {
            let _ = tx.lock().unwrap().send(c);
        })
        .unwrap();
        std::thread::sleep(Duration::from_millis(300));
        fs::write(t.0.join("songs/a1.json"), SONG).unwrap();
        let got = rx.recv_timeout(Duration::from_secs(5)).expect("a change");
        assert!(
            matches!(got, Change::Item(ref i) if i.id == "a1"),
            "{got:?}"
        );
    }
}
