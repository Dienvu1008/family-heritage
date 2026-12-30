fn main() {
    // Restrict the app's own commands: they are callable only where a capability grants them
    // (capabilities/setup.json grants them to the bundled setup page, never to remote origins).
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&["get_server", "set_server", "app_version"]),
        ),
    )
    .expect("failed to run tauri-build");
}
