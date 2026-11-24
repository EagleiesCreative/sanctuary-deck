//! On-disk storage for the library and imported Bible translations.
//!
//! Everything here takes the app data folder as a plain `&Path` so it can be unit-tested
//! without Tauri. Writes go to a temporary file first and are then renamed over the real
//! one, so a crash mid-save never leaves a half-written library.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::Serialize;

const LIBRARY_FILE: &str = "library.json";
const BACKUP_DIR: &str = "backups";
const BIBLE_DIR: &str = "bibles";
/// At most one backup per this many seconds, so frequent saves don't flood the folder.
pub const BACKUP_INTERVAL_SECS: u64 = 600;
pub const KEEP_BACKUPS: usize = 20;

/// Tracks the last save so a late-arriving older save can't overwrite a newer one.
pub struct SaveState {
    pub last_seq: u64,
    pub last_backup_secs: Option<u64>,
}

impl SaveState {
    pub const fn new() -> Self {
        Self {
            last_seq: 0,
            last_backup_secs: None,
        }
    }
}

#[derive(Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Loaded {
    pub json: String,
    /// Backup file name when the main library file was missing or damaged.
    pub recovered_from: Option<String>,
}

fn is_json(text: &str) -> bool {
    serde_json::from_str::<serde_json::Value>(text).is_ok()
}

/// Backup files, oldest first. Names embed a zero-padded timestamp, so name order is time order.
fn backups(dir: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(dir.join(BACKUP_DIR)) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            p.file_name()
                .and_then(|n| n.to_str())
                .is_some_and(|n| n.starts_with("library-") && n.ends_with(".json"))
        })
        .collect();
    files.sort();
    files
}

/// Writes `contents` to `path` via a temporary file in the same folder, then renames it into place.
pub(crate) fn write_atomic(path: &Path, contents: &str) -> Result<(), String> {
    let tmp = path.with_extension("json.tmp");
    let mut file = fs::File::create(&tmp).map_err(|e| e.to_string())?;
    file.write_all(contents.as_bytes())
        .map_err(|e| e.to_string())?;
    file.sync_all().map_err(|e| e.to_string())?;
    drop(file);
    // On Windows, rename replaces an existing file (MOVEFILE_REPLACE_EXISTING).
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

/// Reads the library, falling back to the newest valid backup if the main file is missing or damaged.
/// `Ok(None)` means there is no library yet (first run).
pub fn read_library(dir: &Path) -> Result<Option<Loaded>, String> {
    let main = dir.join(LIBRARY_FILE);
    let main_exists = main.exists();
    if main_exists
        && let Ok(json) = fs::read_to_string(&main)
        && is_json(&json)
    {
        return Ok(Some(Loaded {
            json,
            recovered_from: None,
        }));
    }
    let saved = backups(dir);
    for path in saved.iter().rev() {
        if let Ok(json) = fs::read_to_string(path)
            && is_json(&json)
        {
            let name = path.file_name().map(|n| n.to_string_lossy().into_owned());
            return Ok(Some(Loaded {
                json,
                recovered_from: name,
            }));
        }
    }
    if main_exists || !saved.is_empty() {
        return Err("library file is damaged and no valid backup was found".into());
    }
    Ok(None)
}

/// Saves the library. Returns `Ok(false)` when `seq` is older than the last save (ignored).
pub fn write_library(
    dir: &Path,
    json: &str,
    seq: u64,
    now_secs: u64,
    state: &mut SaveState,
) -> Result<bool, String> {
    if seq <= state.last_seq {
        return Ok(false);
    }
    if !is_json(json) {
        return Err("refusing to save a library that is not valid JSON".into());
    }
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let main = dir.join(LIBRARY_FILE);
    let due = state
        .last_backup_secs
        .is_none_or(|t| now_secs.saturating_sub(t) >= BACKUP_INTERVAL_SECS);
    if due && main.exists() {
        let backup_dir = dir.join(BACKUP_DIR);
        fs::create_dir_all(&backup_dir).map_err(|e| e.to_string())?;
        // Copy the previous good file before it is replaced.
        fs::copy(
            &main,
            backup_dir.join(format!("library-{now_secs:012}.json")),
        )
        .map_err(|e| e.to_string())?;
        prune_backups(dir, KEEP_BACKUPS);
        state.last_backup_secs = Some(now_secs);
    }
    write_atomic(&main, json)?;
    state.last_seq = seq;
    Ok(true)
}

/// Deletes the oldest backups beyond `keep`. Failures are ignored: a leftover backup is harmless.
fn prune_backups(dir: &Path, keep: usize) {
    let all = backups(dir);
    if all.len() > keep {
        for old in &all[..all.len() - keep] {
            let _ = fs::remove_file(old);
        }
    }
}

/// A translation abbreviation is also its file name, so only short alphanumeric names are allowed.
pub fn valid_abbr(abbr: &str) -> bool {
    (1..=12).contains(&abbr.len()) && abbr.chars().all(|c| c.is_ascii_alphanumeric())
}

fn bible_path(dir: &Path, abbr: &str) -> Result<PathBuf, String> {
    if !valid_abbr(abbr) {
        return Err(format!("invalid translation abbreviation: {abbr}"));
    }
    Ok(dir.join(BIBLE_DIR).join(format!("{abbr}.json")))
}

/// Abbreviations of the imported translations, sorted.
pub fn list_bibles(dir: &Path) -> Vec<String> {
    let Ok(entries) = fs::read_dir(dir.join(BIBLE_DIR)) else {
        return Vec::new();
    };
    let mut names: Vec<String> = entries
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p| p.file_stem().map(|s| s.to_string_lossy().into_owned()))
        .filter(|s| valid_abbr(s))
        .collect();
    names.sort();
    names
}

pub fn write_bible(dir: &Path, abbr: &str, json: &str) -> Result<(), String> {
    let path = bible_path(dir, abbr)?;
    if !is_json(json) {
        return Err("the Bible file is not valid JSON".into());
    }
    fs::create_dir_all(dir.join(BIBLE_DIR)).map_err(|e| e.to_string())?;
    write_atomic(&path, json)
}

pub fn read_bible(dir: &Path, abbr: &str) -> Result<String, String> {
    fs::read_to_string(bible_path(dir, abbr)?).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A fresh, empty folder for one test; removed when dropped.
    struct TempDir(PathBuf);
    impl TempDir {
        fn new(name: &str) -> Self {
            let p =
                std::env::temp_dir().join(format!("stagecast-test-{}-{name}", std::process::id()));
            let _ = fs::remove_dir_all(&p);
            fs::create_dir_all(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn first_run_has_no_library() {
        let t = TempDir::new("first-run");
        assert_eq!(read_library(&t.0), Ok(None));
    }

    #[test]
    fn round_trip() {
        let t = TempDir::new("round-trip");
        let mut s = SaveState::new();
        assert_eq!(
            write_library(&t.0, r#"{"songs":[]}"#, 1, 0, &mut s),
            Ok(true)
        );
        let loaded = read_library(&t.0).unwrap().unwrap();
        assert_eq!(loaded.json, r#"{"songs":[]}"#);
        assert_eq!(loaded.recovered_from, None);
    }

    #[test]
    fn stale_save_is_ignored() {
        let t = TempDir::new("stale");
        let mut s = SaveState::new();
        write_library(&t.0, r#"{"v":5}"#, 5, 0, &mut s).unwrap();
        assert_eq!(write_library(&t.0, r#"{"v":4}"#, 4, 1, &mut s), Ok(false));
        assert_eq!(read_library(&t.0).unwrap().unwrap().json, r#"{"v":5}"#);
    }

    #[test]
    fn invalid_json_is_rejected() {
        let t = TempDir::new("invalid");
        let mut s = SaveState::new();
        write_library(&t.0, r#"{"ok":true}"#, 1, 0, &mut s).unwrap();
        assert!(write_library(&t.0, "{oops", 2, 1, &mut s).is_err());
        assert_eq!(read_library(&t.0).unwrap().unwrap().json, r#"{"ok":true}"#);
    }

    #[test]
    fn recovers_from_newest_backup() {
        let t = TempDir::new("recover");
        let mut s = SaveState::new();
        write_library(&t.0, r#"{"v":1}"#, 1, 0, &mut s).unwrap();
        // Second save backs up v1 before writing v2.
        write_library(&t.0, r#"{"v":2}"#, 2, 10, &mut s).unwrap();
        fs::write(t.0.join(LIBRARY_FILE), "garbage").unwrap();
        let loaded = read_library(&t.0).unwrap().unwrap();
        assert_eq!(loaded.json, r#"{"v":1}"#);
        assert_eq!(
            loaded.recovered_from.as_deref(),
            Some("library-000000000010.json")
        );
    }

    #[test]
    fn damaged_without_backup_is_an_error() {
        let t = TempDir::new("damaged");
        fs::write(t.0.join(LIBRARY_FILE), "garbage").unwrap();
        assert!(read_library(&t.0).is_err());
    }

    #[test]
    fn backups_respect_interval() {
        let t = TempDir::new("interval");
        let mut s = SaveState::new();
        write_library(&t.0, "{}", 1, 0, &mut s).unwrap(); // nothing to back up yet
        write_library(&t.0, "{}", 2, 100, &mut s).unwrap(); // first backup
        write_library(&t.0, "{}", 3, 200, &mut s).unwrap(); // too soon
        write_library(&t.0, "{}", 4, 700, &mut s).unwrap(); // due again
        assert_eq!(backups(&t.0).len(), 2);
    }

    #[test]
    fn prunes_to_keep_limit() {
        let t = TempDir::new("prune");
        let mut s = SaveState::new();
        for i in 0..=25u64 {
            write_library(&t.0, "{}", i + 1, i * BACKUP_INTERVAL_SECS, &mut s).unwrap();
        }
        let left = backups(&t.0);
        assert_eq!(left.len(), KEEP_BACKUPS);
        // The newest backup survived.
        let newest = format!("library-{:012}.json", 25 * BACKUP_INTERVAL_SECS);
        assert!(left.last().unwrap().ends_with(newest));
    }

    #[test]
    fn abbreviation_rules() {
        assert!(valid_abbr("TB"));
        assert!(valid_abbr("KJV"));
        assert!(!valid_abbr(""));
        assert!(!valid_abbr("../x"));
        assert!(!valid_abbr("a b"));
        assert!(!valid_abbr("ABCDEFGHIJKLM"));
    }

    #[test]
    fn bible_round_trip_and_list() {
        let t = TempDir::new("bible");
        write_bible(&t.0, "TB", r#"{"abbr":"TB"}"#).unwrap();
        assert_eq!(list_bibles(&t.0), vec!["TB".to_string()]);
        assert_eq!(read_bible(&t.0, "TB").unwrap(), r#"{"abbr":"TB"}"#);
        assert!(write_bible(&t.0, "../evil", "{}").is_err());
        assert!(read_bible(&t.0, "../evil").is_err());
    }
}
