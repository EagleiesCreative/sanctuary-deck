//! Speech models for Spoken Scripture (whisper.cpp files). They aren't shipped with the app: the
//! first time someone switches listening on, one is downloaded into the app's data folder (with
//! progress), or copied from a file they already have, for churches whose network blocks the
//! download. Every file is checked against its known size and SHA-256 before it's used.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};

use serde::Serialize;
use sha2::{Digest, Sha256};

pub struct Model {
    pub id: &'static str,
    pub name: &'static str,
    pub file: &'static str,
    pub size: u64,
    pub sha256: &'static str,
}

/// Checked in the spike (plan: spoken-scripture.plan.md). Accurate reads Indonesian verse numbers
/// reliably; Fast is lighter but got a chapter wrong on a real sermon.
pub const MODELS: &[Model] = &[
    Model {
        id: "accurate",
        name: "Accurate",
        file: "ggml-small-q5_1.bin",
        size: 190_085_487,
        sha256: "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb",
    },
    Model {
        id: "fast",
        name: "Fast",
        file: "ggml-base-q5_1.bin",
        size: 59_707_625,
        sha256: "422f1ae452ade6f30a004d7e5c6a43195e4433bc370bf23fac9cc591f01a8898",
    },
];

const BASE_URL: &str = "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/";

static CANCEL: AtomicBool = AtomicBool::new(false);

pub fn find(id: &str) -> Option<&'static Model> {
    MODELS.iter().find(|m| m.id == id)
}

pub fn dir(data: &Path) -> PathBuf {
    data.join("models")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelState {
    pub id: &'static str,
    pub name: &'static str,
    pub size: u64,
    pub installed: bool,
}

/// Every model and whether it's on this computer. (Installed means the file is there at its full
/// size; it was checked when it arrived.)
pub fn list(data: &Path) -> Vec<ModelState> {
    MODELS
        .iter()
        .map(|m| ModelState {
            id: m.id,
            name: m.name,
            size: m.size,
            installed: installed_path(data, m.id).is_some(),
        })
        .collect()
}

pub fn installed_path(data: &Path, id: &str) -> Option<PathBuf> {
    let m = find(id)?;
    let p = dir(data).join(m.file);
    (fs::metadata(&p).ok()?.len() == m.size).then_some(p)
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// SHA-256 of a whole file, in lowercase hex.
#[cfg(test)]
pub fn sha256_file(path: &Path) -> Result<String, String> {
    let mut f = File::open(path).map_err(|e| e.to_string())?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 20];
    loop {
        let n = f.read(&mut buf).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
    }
    Ok(hex(&h.finalize()))
}

/// Copies bytes from `src` into `dest`, hashing them and reporting progress; stops when cancelled.
fn copy_checked(
    src: &mut impl Read,
    dest: &Path,
    total: u64,
    progress: &dyn Fn(u64, u64),
) -> Result<(u64, String), String> {
    let mut out = File::create(dest).map_err(|e| format!("couldn't save the model: {e}"))?;
    let mut h = Sha256::new();
    let mut buf = vec![0u8; 1 << 16];
    let mut done = 0u64;
    let mut last = 0u64;
    loop {
        if CANCEL.load(Ordering::Relaxed) {
            return Err("cancelled".into());
        }
        let n = src
            .read(&mut buf)
            .map_err(|e| format!("the download stopped: {e}"))?;
        if n == 0 {
            break;
        }
        h.update(&buf[..n]);
        out.write_all(&buf[..n])
            .map_err(|e| format!("couldn't save the model: {e}"))?;
        done += n as u64;
        // About every 1 MB.
        if done - last >= 1 << 20 {
            last = done;
            progress(done, total);
        }
    }
    out.flush().map_err(|e| e.to_string())?;
    progress(done, total);
    Ok((done, hex(&h.finalize())))
}

/// Puts a checked `.part` file in place, or deletes it and says why not.
fn finish(part: &Path, m: &Model, got: (u64, String)) -> Result<PathBuf, String> {
    let (size, sha) = got;
    if size != m.size || sha != m.sha256 {
        let _ = fs::remove_file(part);
        return Err(format!(
            "The {} speech model didn't arrive complete (got {} of {} MB). Please try again.",
            m.name,
            size / 1_000_000,
            m.size / 1_000_000
        ));
    }
    let dest = part.with_extension("bin");
    fs::rename(part, &dest).map_err(|e| e.to_string())?;
    Ok(dest)
}

/// Downloads a model, reporting (bytes done, total). Replaces nothing until the new file is checked.
pub fn download(data: &Path, id: &str, progress: &dyn Fn(u64, u64)) -> Result<PathBuf, String> {
    let m = find(id).ok_or("unknown speech model")?;
    if let Some(p) = installed_path(data, id) {
        return Ok(p);
    }
    fs::create_dir_all(dir(data)).map_err(|e| e.to_string())?;
    CANCEL.store(false, Ordering::Relaxed);
    let resp = ureq::get(&format!("{BASE_URL}{}", m.file))
        .call()
        .map_err(|e| format!("Couldn't reach the download site ({e}). Check the internet connection, or use a model file you already have."))?;
    let part = dir(data).join(m.file).with_extension("part");
    let mut body = resp.into_reader();
    let got = copy_checked(&mut body, &part, m.size, progress).inspect_err(|_| {
        let _ = fs::remove_file(&part);
    })?;
    finish(&part, m, got)
}

pub fn cancel() {
    CANCEL.store(true, Ordering::Relaxed);
}

/// Copies a model file someone already has (downloaded on another computer). Returns its id.
pub fn import(data: &Path, src: &Path) -> Result<&'static str, String> {
    let size = fs::metadata(src).map_err(|e| e.to_string())?.len();
    let m = MODELS
        .iter()
        .find(|m| m.size == size)
        .ok_or("That file isn't one of the speech models Sanctuary uses (ggml-small-q5_1.bin or ggml-base-q5_1.bin).")?;
    fs::create_dir_all(dir(data)).map_err(|e| e.to_string())?;
    CANCEL.store(false, Ordering::Relaxed);
    let part = dir(data).join(m.file).with_extension("part");
    let mut f = File::open(src).map_err(|e| e.to_string())?;
    let got = copy_checked(&mut f, &part, size, &|_, _| {}).inspect_err(|_| {
        let _ = fs::remove_file(&part);
    })?;
    finish(&part, m, got)
        .map_err(|_| format!("That file is damaged or not the real {} model.", m.name))?;
    Ok(m.id)
}

pub fn remove(data: &Path, id: &str) -> Result<(), String> {
    let m = find(id).ok_or("unknown speech model")?;
    let p = dir(data).join(m.file);
    if p.exists() {
        fs::remove_file(p).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(name: &str) -> PathBuf {
        let d =
            std::env::temp_dir().join(format!("sanctuary-models-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&d);
        fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn hashes_files() {
        let d = temp("hash");
        let f = d.join("x");
        fs::write(&f, b"abc").unwrap();
        assert_eq!(
            sha256_file(&f).unwrap(),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
    }

    #[test]
    fn refuses_files_that_are_not_models() {
        let d = temp("import");
        let f = d.join("song.txt");
        fs::write(&f, b"not a model").unwrap();
        assert!(import(&d, &f).is_err());
        assert!(list(&d).iter().all(|m| !m.installed));
    }

    #[test]
    fn a_wrong_download_is_thrown_away() {
        let d = temp("bad");
        let part = d.join("ggml-base-q5_1.part");
        let mut src: &[u8] = b"short and wrong";
        let got = copy_checked(&mut src, &part, 15, &|_, _| {}).unwrap();
        assert!(finish(&part, find("fast").unwrap(), got).is_err());
        assert!(!part.exists());
        assert!(installed_path(&d, "fast").is_none());
    }
}
