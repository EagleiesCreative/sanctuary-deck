//! Sanctuary Bundles (`.snct`): songs, a song folder or a playlist packed with the pictures, videos
//! and sounds they use, to carry them to another computer running Sanctuary Deck.
//!
//! A bundle is an ordinary zip file (stored, not compressed: media is compressed already) with
//! `sanctuary.json` (what the frontend packed; see src/shared/bundle.ts) and the files under
//! `media/`. Only zips up to 4 GB and 65,535 files; no zip64.

use std::fs::File;
use std::io::{BufReader, BufWriter, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

/// The bundle's description of its songs, folders and playlist.
pub const MANIFEST: &str = "sanctuary.json";
const MEDIA_DIR: &str = "media/";
const MAX_MANIFEST: u32 = 64 << 20;

const SIG_LOCAL: u32 = 0x0403_4b50;
const SIG_CENTRAL: u32 = 0x0201_4b50;
const SIG_END: u32 = 0x0605_4b50;
/// Bit 11: names are UTF-8.
const FLAG_UTF8: u16 = 0x0800;
const VERSION: u16 = 20;
/// 1 Jan 2025 in DOS time; zips need a date, and it isn't used.
const DOS_DATE: u16 = (45 << 9) | (1 << 5) | 1;

struct Entry {
    name: String,
    crc: u32,
    size: u32,
    /// Where the entry's local header starts.
    offset: u32,
}

fn u16le(b: &[u8], at: usize) -> u16 {
    u16::from_le_bytes([b[at], b[at + 1]])
}
fn u32le(b: &[u8], at: usize) -> u32 {
    u32::from_le_bytes([b[at], b[at + 1], b[at + 2], b[at + 3]])
}

fn too_big() -> String {
    "the bundle would be over 4 GB; export fewer songs or smaller videos".into()
}

fn local_header(name: &str, crc: u32, size: u32) -> Vec<u8> {
    let mut h = Vec::with_capacity(30 + name.len());
    h.extend_from_slice(&SIG_LOCAL.to_le_bytes());
    h.extend_from_slice(&VERSION.to_le_bytes());
    h.extend_from_slice(&FLAG_UTF8.to_le_bytes());
    h.extend_from_slice(&0u16.to_le_bytes()); // stored
    h.extend_from_slice(&0u16.to_le_bytes()); // time
    h.extend_from_slice(&DOS_DATE.to_le_bytes());
    h.extend_from_slice(&crc.to_le_bytes());
    h.extend_from_slice(&size.to_le_bytes());
    h.extend_from_slice(&size.to_le_bytes());
    h.extend_from_slice(&(name.len() as u16).to_le_bytes());
    h.extend_from_slice(&0u16.to_le_bytes());
    h.extend_from_slice(name.as_bytes());
    h
}

struct Writer {
    out: BufWriter<File>,
    pos: u64,
    entries: Vec<Entry>,
}

impl Writer {
    fn add(&mut self, name: &str, src: &mut dyn Read) -> Result<(), String> {
        let offset = u32::try_from(self.pos).map_err(|_| too_big())?;
        if self.entries.len() >= u16::MAX as usize {
            return Err("too many files for one bundle".into());
        }
        let head = local_header(name, 0, 0);
        self.out.write_all(&head).map_err(|e| e.to_string())?;
        let mut crc = crc32fast::Hasher::new();
        let mut size: u64 = 0;
        let mut buf = vec![0u8; 1 << 20];
        loop {
            let n = src.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 {
                break;
            }
            crc.update(&buf[..n]);
            self.out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
            size += n as u64;
        }
        let size = u32::try_from(size).map_err(|_| too_big())?;
        let crc = crc.finalize();
        // Go back and fill in the checksum and size, now that they are known.
        let end = self.pos + head.len() as u64 + size as u64;
        u32::try_from(end).map_err(|_| too_big())?;
        self.out.flush().map_err(|e| e.to_string())?;
        let f2 = self.out.get_mut();
        f2.seek(SeekFrom::Start(self.pos + 14))
            .map_err(|e| e.to_string())?;
        let mut patch = Vec::with_capacity(12);
        patch.extend_from_slice(&crc.to_le_bytes());
        patch.extend_from_slice(&size.to_le_bytes());
        patch.extend_from_slice(&size.to_le_bytes());
        f2.write_all(&patch).map_err(|e| e.to_string())?;
        f2.seek(SeekFrom::Start(end)).map_err(|e| e.to_string())?;
        self.pos = end;
        self.entries.push(Entry {
            name: name.to_string(),
            crc,
            size,
            offset,
        });
        Ok(())
    }

    fn finish(mut self) -> Result<(), String> {
        let start = u32::try_from(self.pos).map_err(|_| too_big())?;
        let mut cd = Vec::new();
        for e in &self.entries {
            cd.extend_from_slice(&SIG_CENTRAL.to_le_bytes());
            cd.extend_from_slice(&VERSION.to_le_bytes()); // made by
            cd.extend_from_slice(&VERSION.to_le_bytes()); // needed
            cd.extend_from_slice(&FLAG_UTF8.to_le_bytes());
            cd.extend_from_slice(&0u16.to_le_bytes()); // stored
            cd.extend_from_slice(&0u16.to_le_bytes());
            cd.extend_from_slice(&DOS_DATE.to_le_bytes());
            cd.extend_from_slice(&e.crc.to_le_bytes());
            cd.extend_from_slice(&e.size.to_le_bytes());
            cd.extend_from_slice(&e.size.to_le_bytes());
            cd.extend_from_slice(&(e.name.len() as u16).to_le_bytes());
            cd.extend_from_slice(&[0u8; 12]); // extra, comment, disk, attributes
            cd.extend_from_slice(&e.offset.to_le_bytes());
            cd.extend_from_slice(e.name.as_bytes());
        }
        let size = u32::try_from(cd.len()).map_err(|_| too_big())?;
        start.checked_add(size).ok_or_else(too_big)?;
        let n = self.entries.len() as u16;
        cd.extend_from_slice(&SIG_END.to_le_bytes());
        cd.extend_from_slice(&[0u8; 4]); // disk numbers
        cd.extend_from_slice(&n.to_le_bytes());
        cd.extend_from_slice(&n.to_le_bytes());
        cd.extend_from_slice(&size.to_le_bytes());
        cd.extend_from_slice(&start.to_le_bytes());
        cd.extend_from_slice(&0u16.to_le_bytes());
        self.out.write_all(&cd).map_err(|e| e.to_string())?;
        self.out.flush().map_err(|e| e.to_string())?;
        self.out.get_ref().sync_all().map_err(|e| e.to_string())
    }
}

/// Writes a bundle to `dest`: the manifest, then each `(file on this computer, name in the bundle)`.
/// Files that can't be read are left out and returned, so the operator can be told.
pub fn write(
    dest: &Path,
    manifest: &str,
    files: &[(String, String)],
) -> Result<Vec<String>, String> {
    let part = dest.with_extension("snct-part");
    let file =
        File::create(&part).map_err(|e| format!("could not create {}: {e}", dest.display()))?;
    let mut w = Writer {
        out: BufWriter::new(file),
        pos: 0,
        entries: Vec::new(),
    };
    let mut missing = Vec::new();
    let result = (|| {
        w.add(MANIFEST, &mut manifest.as_bytes())?;
        for (src, inner) in files {
            if !inner.starts_with(MEDIA_DIR) || safe_name(&inner[MEDIA_DIR.len()..]).is_none() {
                return Err(format!("bad file name in bundle: {inner}"));
            }
            match File::open(src) {
                Ok(f) => w.add(inner, &mut BufReader::new(f))?,
                Err(_) => missing.push(src.clone()),
            }
        }
        Ok(())
    })();
    let result = result.and_then(|()| w.finish());
    if let Err(e) = result {
        let _ = std::fs::remove_file(&part);
        return Err(e);
    }
    std::fs::rename(&part, dest).map_err(|e| {
        let _ = std::fs::remove_file(&part);
        e.to_string()
    })?;
    Ok(missing)
}

/// A media file name from a bundle, if it is a plain file name (no folders, no "..").
fn safe_name(name: &str) -> Option<&str> {
    let ok = !name.is_empty()
        && name.len() <= 200
        && name != "."
        && name != ".."
        && !name.starts_with('.')
        && !name.chars().any(|c| {
            c.is_control() || matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|')
        });
    ok.then_some(name)
}

fn entries(f: &mut File) -> Result<Vec<Entry>, String> {
    let bad = || "this is not a Sanctuary Bundle, or it is damaged".to_string();
    let len = f.seek(SeekFrom::End(0)).map_err(|e| e.to_string())?;
    let tail_len = len.min(22 + 65_535);
    f.seek(SeekFrom::Start(len - tail_len))
        .map_err(|e| e.to_string())?;
    let mut tail = vec![0u8; tail_len as usize];
    f.read_exact(&mut tail).map_err(|e| e.to_string())?;
    let end = (0..tail.len().saturating_sub(21))
        .rev()
        .find(|&i| u32le(&tail, i) == SIG_END)
        .ok_or_else(bad)?;
    let count = u16le(&tail, end + 10) as usize;
    let cd_size = u32le(&tail, end + 12) as u64;
    let cd_start = u32le(&tail, end + 16) as u64;
    if cd_start + cd_size > len {
        return Err(bad());
    }
    f.seek(SeekFrom::Start(cd_start))
        .map_err(|e| e.to_string())?;
    let mut cd = vec![0u8; cd_size as usize];
    f.read_exact(&mut cd).map_err(|e| e.to_string())?;
    let mut out = Vec::with_capacity(count);
    let mut at = 0;
    for _ in 0..count {
        if at + 46 > cd.len() || u32le(&cd, at) != SIG_CENTRAL {
            return Err(bad());
        }
        let method = u16le(&cd, at + 10);
        let crc = u32le(&cd, at + 16);
        let comp = u32le(&cd, at + 20);
        let size = u32le(&cd, at + 24);
        let name_len = u16le(&cd, at + 28) as usize;
        let extra = u16le(&cd, at + 30) as usize + u16le(&cd, at + 32) as usize;
        let offset = u32le(&cd, at + 42);
        let name = cd.get(at + 46..at + 46 + name_len).ok_or_else(bad)?;
        let name = String::from_utf8_lossy(name).into_owned();
        if method != 0 || comp != size {
            return Err(format!(
                "“{name}” in this bundle is compressed; bundles made by Sanctuary Deck aren't, so it was probably repacked by another program"
            ));
        }
        out.push(Entry {
            name,
            crc,
            size,
            offset,
        });
        at += 46 + name_len + extra;
    }
    Ok(out)
}

/// Copies one entry's bytes into `out`, checking its checksum.
fn copy_entry(f: &mut File, e: &Entry, out: &mut dyn Write) -> Result<(), String> {
    f.seek(SeekFrom::Start(e.offset as u64))
        .map_err(|e| e.to_string())?;
    let mut head = [0u8; 30];
    f.read_exact(&mut head).map_err(|e| e.to_string())?;
    if u32le(&head, 0) != SIG_LOCAL {
        return Err(format!("“{}” in the bundle is damaged", e.name));
    }
    let skip = u16le(&head, 26) as i64 + u16le(&head, 28) as i64;
    f.seek(SeekFrom::Current(skip)).map_err(|e| e.to_string())?;
    let mut crc = crc32fast::Hasher::new();
    let mut left = e.size as usize;
    let mut buf = vec![0u8; 1 << 20];
    while left > 0 {
        let n = left.min(buf.len());
        f.read_exact(&mut buf[..n]).map_err(|e| e.to_string())?;
        crc.update(&buf[..n]);
        out.write_all(&buf[..n]).map_err(|e| e.to_string())?;
        left -= n;
    }
    if crc.finalize() != e.crc {
        return Err(format!("“{}” in the bundle is damaged", e.name));
    }
    Ok(())
}

/// What an opened bundle gives the frontend: its manifest and where each media file now is.
#[derive(serde::Serialize)]
pub struct Opened {
    pub manifest: String,
    /// (name in the bundle, file on this computer)
    pub files: Vec<(String, String)>,
}

/// Opens a bundle: reads its manifest and copies its media files into `media_dir` (made only when
/// there are some), each under its own name, numbered when the name is taken.
pub fn open(path: &Path, media_dir: &Path) -> Result<Opened, String> {
    let mut f = File::open(path).map_err(|e| format!("could not open {}: {e}", path.display()))?;
    let list = entries(&mut f)?;
    let man = list
        .iter()
        .find(|e| e.name == MANIFEST)
        .ok_or("this zip is not a Sanctuary Bundle (it has no sanctuary.json)")?;
    if man.size > MAX_MANIFEST {
        return Err("the bundle's song list is too large".into());
    }
    let mut json = Vec::with_capacity(man.size as usize);
    copy_entry(&mut f, man, &mut json)?;
    let manifest =
        String::from_utf8(json).map_err(|_| "the bundle's song list is damaged".to_string())?;
    let mut files = Vec::new();
    for e in list.iter().filter(|e| e.name.starts_with(MEDIA_DIR)) {
        let Some(name) = safe_name(&e.name[MEDIA_DIR.len()..]) else {
            continue;
        };
        std::fs::create_dir_all(media_dir).map_err(|e| e.to_string())?;
        let dest = free_path(media_dir, name);
        let mut out = BufWriter::new(File::create(&dest).map_err(|e| e.to_string())?);
        let copied =
            copy_entry(&mut f, e, &mut out).and_then(|()| out.flush().map_err(|e| e.to_string()));
        if let Err(err) = copied {
            drop(out);
            let _ = std::fs::remove_file(&dest);
            return Err(err);
        }
        files.push((e.name.clone(), dest.to_string_lossy().into_owned()));
    }
    Ok(Opened { manifest, files })
}

/// `dir/name`, or `dir/name 2.ext`… when that is taken.
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let first = dir.join(name);
    if !first.exists() {
        return first;
    }
    let (stem, ext) = match name.rfind('.') {
        Some(i) if i > 0 => (&name[..i], &name[i..]),
        _ => (name, ""),
    };
    (2..)
        .map(|n| dir.join(format!("{stem} {n}{ext}")))
        .find(|p| !p.exists())
        .expect("some number is free")
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Tmp(PathBuf);
    impl Tmp {
        fn new(name: &str) -> Self {
            let p = std::env::temp_dir().join(format!("snct-test-{name}-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&p);
            std::fs::create_dir_all(&p).unwrap();
            Self(p)
        }
    }
    impl Drop for Tmp {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn round_trip() {
        let t = Tmp::new("rt");
        let pic = t.0.join("pic.jpg");
        std::fs::write(&pic, b"not really a jpeg").unwrap();
        let big = t.0.join("big.mp4");
        std::fs::write(&big, vec![7u8; 3 << 20]).unwrap();
        let dest = t.0.join("Hymns.snct");
        let files = vec![
            (
                pic.to_string_lossy().into_owned(),
                "media/0001-pic.jpg".to_string(),
            ),
            (
                big.to_string_lossy().into_owned(),
                "media/0002-big.mp4".to_string(),
            ),
            (
                t.0.join("gone.png").to_string_lossy().into_owned(),
                "media/0003-gone.png".to_string(),
            ),
        ];
        let missing = write(&dest, r#"{"format":"sanctuary-bundle"}"#, &files).unwrap();
        assert_eq!(missing.len(), 1);
        assert!(!dest.with_extension("snct-part").exists());

        let into = t.0.join("in");
        let opened = open(&dest, &into).unwrap();
        assert_eq!(opened.manifest, r#"{"format":"sanctuary-bundle"}"#);
        assert_eq!(opened.files.len(), 2);
        assert_eq!(
            std::fs::read(&opened.files[0].1).unwrap(),
            b"not really a jpeg"
        );
        assert_eq!(std::fs::read(&opened.files[1].1).unwrap().len(), 3 << 20);
        // Opening again keeps the first copies and numbers the new ones.
        let again = open(&dest, &into).unwrap();
        assert!(again.files[0].1.ends_with("0001-pic 2.jpg"));
    }

    #[test]
    fn refuses_damage_and_strangers() {
        let t = Tmp::new("bad");
        let dest = t.0.join("x.snct");
        write(&dest, "{}", &[]).unwrap();
        let mut bytes = std::fs::read(&dest).unwrap();
        bytes[44] ^= 0xff; // the manifest's first byte (after the 30-byte header and its name)
        std::fs::write(&dest, &bytes).unwrap();
        assert!(open(&dest, &t.0).is_err());
        std::fs::write(&dest, b"hello").unwrap();
        assert!(open(&dest, &t.0).is_err());
        let evil = vec![("x".to_string(), "media/../../evil".to_string())];
        assert!(write(&t.0.join("y.snct"), "{}", &evil).is_err());
    }

    #[test]
    fn plain_names_only() {
        assert_eq!(safe_name("0001-Hymn.jpg"), Some("0001-Hymn.jpg"));
        for bad in ["", "..", "../x", "a/b", "a\\b", ".hidden", "c:x"] {
            assert_eq!(safe_name(bad), None, "{bad}");
        }
    }
}
