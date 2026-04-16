use std::path::PathBuf;

/// Find the CS 1.6 cstrike folder in common Steam install locations
#[tauri::command]
fn find_cstrike_folder() -> Option<String> {
    let candidates = vec![
        // Default Steam install paths on Windows
        r"C:\Program Files (x86)\Steam\steamapps\common\Half-Life\cstrike",
        r"C:\Program Files\Steam\steamapps\common\Half-Life\cstrike",
        r"D:\Steam\steamapps\common\Half-Life\cstrike",
        r"D:\SteamLibrary\steamapps\common\Half-Life\cstrike",
        r"E:\SteamLibrary\steamapps\common\Half-Life\cstrike",
    ];

    for path in candidates {
        if PathBuf::from(path).exists() {
            return Some(path.to_string());
        }
    }
    None
}

/// Read a binary file from the cstrike folder (maps, models, etc.)
#[tauri::command]
fn read_game_file(base_path: String, relative_path: String) -> Result<Vec<u8>, String> {
    let full_path = PathBuf::from(&base_path).join(&relative_path);
    std::fs::read(&full_path).map_err(|e| format!("Failed to read {}: {}", full_path.display(), e))
}

/// List files in a directory (for browsing maps, models, etc.)
#[tauri::command]
fn list_directory(path: String) -> Result<Vec<String>, String> {
    let entries = std::fs::read_dir(&path)
        .map_err(|e| format!("Failed to read directory {}: {}", path, e))?;

    let mut files = Vec::new();
    for entry in entries {
        if let Ok(entry) = entry {
            if let Some(name) = entry.file_name().to_str() {
                files.push(name.to_string());
            }
        }
    }
    Ok(files)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![
            find_cstrike_folder,
            read_game_file,
            list_directory,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
