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
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("macos") {
        link_clang_runtime();
    }
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(windows))
        .expect("failed to run the tauri build script");
}

/// whisper.cpp's Metal code checks the macOS version (`@available`), which compiles to a call
/// into clang's runtime library. Rust doesn't link that library, so with a recent Xcode the app
/// failed to link (`___isPlatformVersionAtLeast` undefined). Links it when it can be found.
fn link_clang_runtime() {
    let Ok(out) = std::process::Command::new("xcrun")
        .args(["clang", "--print-resource-dir"])
        .output()
    else {
        return;
    };
    let dir =
        std::path::PathBuf::from(String::from_utf8_lossy(&out.stdout).trim()).join("lib/darwin");
    if dir.join("libclang_rt.osx.a").exists() {
        println!("cargo:rustc-link-search=native={}", dir.display());
        println!("cargo:rustc-link-lib=static=clang_rt.osx");
    }
}

fn embed_manifest() {
    let manifest = std::env::current_dir()
        .expect("build script folder")
        .join("windows-app-manifest.xml");
    println!("cargo:rerun-if-changed={}", manifest.display());
    println!("cargo:rustc-link-arg=/MANIFEST:EMBED");
    println!("cargo:rustc-link-arg=/MANIFESTINPUT:{}", manifest.display());
}
