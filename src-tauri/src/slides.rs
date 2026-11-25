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
        Err(format!("PowerPoint couldn't export the slides: {}", err.trim()))
    }
}

#[cfg(target_os = "macos")]
fn run_exporter(deck: &Path, out: &Path) -> Result<(), String> {
    // Keynote opens .pptx and exports every slide as a picture. The newer and older Keynote have
    // different app ids; whichever is installed is used. The id has to be written into the script:
    // AppleScript looks up Keynote's commands ("export … as slide images") when it compiles.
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
    let missing = |e: &str| e.contains("-1728") || e.contains("-10814") || e.contains("get application");
    let mut last = String::new();
    for id in ["com.apple.Keynote", "com.apple.iWork.Keynote"] {
        let res = Command::new("osascript")
            .arg("-e")
            .arg(script(id))
            .arg(deck)
            .arg(out)
            .output()
            .map_err(|e| e.to_string())?;
        if res.status.success() {
            return Ok(());
        }
        last = String::from_utf8_lossy(&res.stderr).trim().to_string();
        if !missing(&last) {
            break;
        }
    }
    if last.contains("-1743") {
        return Err("Stagecast isn't allowed to use Keynote. Allow it in System Settings ▸ Privacy & Security ▸ Automation, then try again.".into());
    }
    if missing(&last) {
        return Err("Slides as pictures needs Keynote (free from the App Store). Import it as text instead.".into());
    }
    Err(format!("Keynote couldn't export the slides: {last}"))
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn run_exporter(_deck: &Path, _out: &Path) -> Result<(), String> {
    Err("Slides as pictures works on Windows (with PowerPoint) and Mac (with Keynote). Import it as text instead.".into())
}
