//! Updates from the project's GitHub releases (Help ▸ Check for Updates…, and once at launch).
//!
//! A tagged release publishes `latest.json` next to the signed installer (see
//! scripts/updater-manifest.mjs and the Windows installer workflow). The app reads it, and only
//! downloads and installs when the operator says so, so it never restarts during a service.

use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, State};
use tauri_plugin_updater::{Error, Update, UpdaterExt};

/// The update found by the last check, kept until it is installed.
#[derive(Default)]
pub struct Pending(Mutex<Option<Update>>);

#[derive(Serialize)]
pub struct Found {
    version: String,
    current: String,
    notes: Option<String>,
}

/// Looks for a newer version. `None` when this one is the newest, or no release has a build
/// for this computer yet.
#[tauri::command]
pub async fn update_check(
    app: AppHandle,
    pending: State<'_, Pending>,
) -> Result<Option<Found>, String> {
    let updater = app.updater().map_err(|e| e.to_string())?;
    let update = match updater.check().await {
        Ok(u) => u,
        Err(Error::ReleaseNotFound | Error::TargetNotFound(_) | Error::TargetsNotFound(_)) => None,
        Err(e) => return Err(e.to_string()),
    };
    let found = update.as_ref().map(|u| Found {
        version: u.version.clone(),
        current: u.current_version.clone(),
        notes: u.body.clone(),
    });
    *crate::senders::lock(&pending.0) = update;
    Ok(found)
}

/// Downloads and installs the update the last check found, reporting progress as
/// `update-progress` events (bytes so far, total if known), then restarts. On Windows the
/// installer closes the app itself and opens the new version.
#[tauri::command]
pub async fn update_install(app: AppHandle, pending: State<'_, Pending>) -> Result<(), String> {
    let update = crate::senders::lock(&pending.0)
        .take()
        .ok_or("No update to install. Check for updates again.")?;
    let mut got: u64 = 0;
    let events = app.clone();
    update
        .download_and_install(
            move |chunk, total| {
                got += chunk as u64;
                let _ = events.emit("update-progress", (got, total));
            },
            || {},
        )
        .await
        .map_err(|e| e.to_string())?;
    app.restart()
}

#[cfg(test)]
mod tests {
    /// The updater settings in tauri.conf.json parse (a bad one stops the app at launch), and
    /// point at this project's releases.
    #[test]
    fn config_is_valid() {
        let conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let updater = conf["plugins"]["updater"].clone();
        let parsed: tauri_plugin_updater::Config = serde_json::from_value(updater).unwrap();
        assert!(!parsed.pubkey.is_empty());
        assert_eq!(parsed.endpoints.len(), 1);
        assert!(
            parsed.endpoints[0]
                .as_str()
                .ends_with("/releases/latest/download/latest.json")
        );
    }
}
