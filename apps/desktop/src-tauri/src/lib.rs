// Thin shell: all gameplay lives in the TypeScript frontend (apps/game).
// Native features (region-pack downloads, updater) will be added here as plugins.

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("error while running Deshi Bus Sim");
}
