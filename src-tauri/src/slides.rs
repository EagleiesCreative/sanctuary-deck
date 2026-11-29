//! PowerPoint slides as pictures: asks an installed presentation app to export every slide as a
//! PNG, so a sermon deck looks exactly as it was designed. Windows uses Microsoft PowerPoint
//! (through PowerShell); macOS uses Keynote. Without either, the deck can still be imported as text.

use std::path::{Path, PathBuf};
use std::process::Command;

/// Exports each slide of `deck` as a PNG into `out` and returns the picture paths in slide order.
pub fn export_pngs(deck: &Path, out: &Path) -> Result<Vec<String>, String> {
    std::fs::create_dir_all(out).map_err(|e| e.to_string())?;
    run_exporter(deck, out)?;
    let mut pngs: Vec<PathBuf> = std::fs::read_dir(out)
        .map_err(|e| e.to_string())?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| p.extension().is_some_and(|x| x.eq_ignore_ascii_case("png")))
        .collect();
    if pngs.is_empty() {
        return Err("The presentation app didn't produce any slide pictures.".into());
    }
    // Keynote names them "<deck>.001.png"…, PowerPoint "slide-001.png"…: both sort in slide order.
    pngs.sort();
    Ok(pngs
        .into_iter()
        .map(|p| p.to_string_lossy().into_owned())
        .collect())
}

#[cfg(target_os = "windows")]
fn run_exporter(deck: &Path, out: &Path) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    // Paths go in through the environment, so no quoting can break the script.
    const SCRIPT: &str = r#"
$ErrorActionPreference = 'Stop'
try { $app = New-Object -ComObject PowerPoint.Application } catch { [Console]::Error.WriteLine('NO_POWERPOINT'); exit 3 }
$p = $app.Presentations.Open($env:SC_DECK, $true, $false, $false)
try {
  $w = 1920
  $h = [int](1920 * $p.PageSetup.SlideHeight / $p.PageSetup.SlideWidth)
  $i = 0
  foreach ($s in $p.Slides) {
    if ($s.SlideShowTransition.Hidden) { continue }
    $i++
    $s.Export((Join-Path $env:SC_OUT ('slide-{0:D3}.png' -f $i)), 'PNG', $w, $h)
  }
} finally {
  $p.Close()
  if ($app.Presentations.Count -eq 0) { $app.Quit() }
}
"#;
    let res = Command::new("powershell")
        .args([
            "-NoProfile",
            "-NonInteractive",
            "-ExecutionPolicy",
            "Bypass",
            "-Command",
            SCRIPT,
        ])
        .env("SC_DECK", deck)
        .env("SC_OUT", out)
        .creation_flags(CREATE_NO_WINDOW)
        .output()
        .map_err(|e| e.to_string())?;
    if res.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&res.stderr);
    if err.contains("NO_POWERPOINT") {
        Err("Slides as pictures needs Microsoft PowerPoint on this computer. Import it as text instead.".into())
    } else {
        Err(format!(
            "PowerPoint couldn't export the slides: {}",
            err.trim()
        ))
    }
}

/// Asks macOS whether the app with this id is running, without starting it.
/// `None` when no such app is installed.
#[cfg(target_os = "macos")]
fn app_running(id: &str) -> Option<bool> {
    let res = Command::new("osascript")
        .arg("-e")
        .arg(format!(r#"application id "{id}" is running"#))
        .output()
        .ok()?;
    if !res.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&res.stdout).trim() == "true")
}

#[cfg(target_os = "macos")]
fn run_exporter(deck: &Path, out: &Path) -> Result<(), String> {
    // Keynote opens .pptx and exports every slide as a picture. The newer and older Keynote have
    // different app ids; whichever is installed is used. The id has to be written into the script:
    // AppleScript looks up Keynote's commands ("export … as slide images") when it compiles.
    // Nothing here activates Keynote, so a hidden Keynote stays hidden while it works.
    let script = |id: &str| {
        format!(
            r#"
on run argv
  set deckFile to POSIX file (item 1 of argv)
  set outFolder to POSIX file (item 2 of argv)
  with timeout of 600 seconds
    tell application id "{id}"
      set d to open deckFile
      export d to outFolder as slide images with properties {{image format:PNG, skipped slides:false}}
      close d saving no
    end tell
  end timeout
end run
"#
        )
    };
    let Some((id, was_running)) = ["com.apple.Keynote", "com.apple.iWork.Keynote"]
        .into_iter()
        .find_map(|id| app_running(id).map(|r| (id, r)))
    else {
        return Err("Slides as pictures needs Keynote (free from the App Store). Import it as text instead.".into());
    };
    // Keynote sometimes quits in the middle (seen with Keynote 15.2 right after an update):
    // the script then fails with "connection is invalid" (-609) or "application isn't running"
    // (-600). It is started again and asked once more.
    let mut tries = 0;
    loop {
        tries += 1;
        match keynote_export(&script(id), id, was_running, deck, out) {
            Err(e) if tries < 2 && (e.contains("-609") || e.contains("-600")) => {
                let _ = std::fs::remove_dir_all(out);
                std::fs::create_dir_all(out).map_err(|e| e.to_string())?;
                continue;
            }
            Err(e) if e.contains("-609") || e.contains("-600") => {
                return Err("Keynote quit while exporting the slides, twice. Open Keynote once and close any welcome or sign-in window, then import again (or import as text).".into());
            }
            other => return other,
        }
    }
}

/// Runs the export script once, starting Keynote hidden first unless it `was_running` before the
/// import; quits it again afterwards when it was started only for this.
#[cfg(target_os = "macos")]
fn keynote_export(
    script: &str,
    id: &str,
    was_running: bool,
    deck: &Path,
    out: &Path,
) -> Result<(), String> {
    if !was_running {
        // -g: don't bring it to the front; -j: start it hidden (no window, nothing comes forward).
        let started = Command::new("open")
            .args(["-g", "-j", "-b", id])
            .status()
            .map_err(|e| e.to_string())?;
        if !started.success() {
            return Err("Keynote couldn't be started. Import it as text instead.".into());
        }
        for _ in 0..60 {
            if app_running(id) == Some(true) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
        }
    }
    let res = Command::new("osascript")
        .arg("-e")
        .arg(script)
        .arg(deck)
        .arg(out)
        .output()
        .map_err(|e| e.to_string());
    // Started only for this: quit it again so it doesn't linger. One the operator had open stays.
    if !was_running {
        let _ = Command::new("osascript")
            .arg("-e")
            .arg(format!(r#"tell application id "{id}" to quit saving no"#))
            .output();
    }
    let res = res?;
    if res.status.success() {
        return Ok(());
    }
    let err = String::from_utf8_lossy(&res.stderr).trim().to_string();
    if err.contains("-1743") {
        return Err("Sanctuary Deck isn't allowed to use Keynote. Allow it in System Settings ▸ Privacy & Security ▸ Automation, then try again.".into());
    }
    Err(format!("Keynote couldn't export the slides: {err}"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn run_exporter(_deck: &Path, _out: &Path) -> Result<(), String> {
    Err("Slides as pictures works on Windows (with PowerPoint) and Mac (with Keynote). Import it as text instead.".into())
}
