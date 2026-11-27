fn main() {
    // On Windows the manifest (Common Controls 6, which dialogs need) is embedded by the linker for
    // every program built from this crate: the app and also the Rust test program, which tauri-build
    // alone leaves without it, so `cargo test` failed to start (STATUS_ENTRYPOINT_NOT_FOUND).
    let msvc = std::env::var("CARGO_CFG_TARGET_ENV").as_deref() == Ok("msvc");
    let windows = if msvc {
        embed_manifest();
        tauri_build::WindowsAttributes::new_without_app_manifest()
    } else {
        tauri_build::WindowsAttributes::new()
    };
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run the tauri build script");
}

fn embed_manifest() {
    let manifest = std::env::current_dir()
        .expect("build script folder")
        .join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
