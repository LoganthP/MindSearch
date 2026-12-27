fn main() {
    // Only these commands can be called by the interface.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&["pick_folders", "save_file"]))).expect("tauri build failed");
}
