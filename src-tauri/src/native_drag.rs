use crate::state::AppState;
use rusqlite::{Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    path::{Path, PathBuf},
};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDragRequest {
    pub entry_ids: Option<Vec<String>>,
    pub asset_ids: Option<Vec<String>>,
    pub watch_file_ids: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeDragResult {
    pub started: bool,
    pub dropped: bool,
    pub file_count: usize,
    pub effect: u32,
}

/// Normalize Windows extended-length `\\?\` paths into standard Win32 paths so
/// external DCC applications (UE5, Blender, Photoshop, Explorer) accept `CF_HDROP`.
pub fn clean_win32_path_string(path: &Path) -> String {
    let raw = path.to_string_lossy();
    if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{rest}")
    } else if let Some(rest) = raw.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        raw.into_owned()
    }
}

pub fn resolve_drag_paths(
    db: &Connection,
    base_dir: &Path,
    request: &NativeDragRequest,
) -> Result<Vec<PathBuf>, String> {
    let mut seen = HashSet::new();
    let mut resolved = Vec::new();

    let mut push_verified = |candidate: PathBuf| {
        if crate::media_access::reject_links(&candidate).is_err() {
            return;
        }
        if let Ok(canon) = candidate.canonicalize() {
            if canon.is_file() && seen.insert(canon.clone()) {
                resolved.push(canon);
            }
        }
    };

    if let Some(entry_ids) = &request.entry_ids {
        for id in entry_ids.iter().take(200) {
            let row: Option<(String, Option<String>)> = db
                .query_row(
                    "SELECT f.rel_path, x.canonical_path
                     FROM media_entries e
                     JOIN media_files f ON f.id = e.primary_file_id
                     LEFT JOIN media_external_files x ON x.file_id = f.id
                     WHERE e.id = ?1 AND e.deleted_at IS NULL",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some((rel, ext_opt)) = row {
                if let Some(ext) = ext_opt.filter(|s| !s.trim().is_empty()) {
                    push_verified(PathBuf::from(ext));
                    continue;
                }
                if !rel.trim().is_empty() {
                    if let Ok(path) = crate::media::safe_relative(base_dir, &rel) {
                        push_verified(path);
                    }
                }
            }
        }
    }

    if let Some(asset_ids) = &request.asset_ids {
        for id in asset_ids.iter().take(200) {
            let mut stmt = db
                .prepare(
                    "SELECT original_rel_path
                     FROM asset_images
                     WHERE asset_id = ?1
                     ORDER BY is_cover DESC, sort_order ASC
                     LIMIT 1",
                )
                .map_err(|e| e.to_string())?;
            let rel: Option<String> = stmt
                .query_row([id], |r| r.get(0))
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some(rel) = rel.filter(|s| !s.trim().is_empty()) {
                if let Ok(path) = crate::media::safe_relative(base_dir, &rel) {
                    push_verified(path);
                }
            }
        }
    }

    if let Some(watch_ids) = &request.watch_file_ids {
        for id in watch_ids.iter().take(200) {
            let row: Option<(String, String)> = db
                .query_row(
                    "SELECT wf.path, f.full_path
                     FROM watch_folder_files f
                     JOIN watch_folders wf ON wf.id = f.folder_id
                     WHERE f.id = ?1 AND f.available = 1",
                    [id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()
                .map_err(|e| e.to_string())?;
            if let Some((folder_root, file_full)) = row {
                let root_path = PathBuf::from(folder_root);
                let file_path = PathBuf::from(file_full);
                if crate::media_access::reject_links(&root_path).is_ok()
                    && crate::media_access::reject_links(&file_path).is_ok()
                {
                    if let (Ok(canon_root), Ok(canon_file)) =
                        (root_path.canonicalize(), file_path.canonicalize())
                    {
                        if canon_file.starts_with(&canon_root) && canon_file.is_file() {
                            if seen.insert(canon_file.clone()) {
                                resolved.push(canon_file);
                            }
                        }
                    }
                }
            }
        }
    }

    if resolved.is_empty() {
        return Err("没有可拖出的本地实体文件".into());
    }
    Ok(resolved)
}

#[cfg(windows)]
mod win32_drag {
    use super::{clean_win32_path_string, NativeDragResult};
    use std::{ffi::c_void, path::PathBuf, ptr};

    #[repr(C)]
    struct Guid {
        data1: u32,
        data2: u16,
        data3: u16,
        data4: [u8; 8],
    }

    // {0000010e-0000-0000-C000-000000000046}
    const IID_IDATA_OBJECT: Guid = Guid {
        data1: 0x0000_010E,
        data2: 0x0000,
        data3: 0x0000,
        data4: [0xC0, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x46],
    };

    // {b8c0bd9f-ed24-455c-83e6-d5390c4fe8c4}
    const BHID_DATA_OBJECT: Guid = Guid {
        data1: 0xB8C0_BD9F,
        data2: 0xED24,
        data3: 0x455C,
        data4: [0x83, 0xE6, 0xD5, 0x39, 0x0C, 0x4F, 0xE8, 0xC4],
    };

    const DROPEFFECT_COPY: u32 = 1;
    const DROPEFFECT_LINK: u32 = 4;
    const DRAGDROP_S_DROP: i32 = 0x0004_0100;

    #[repr(C)]
    struct IShellItemArrayVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
        bind_to_handler: unsafe extern "system" fn(
            *mut c_void,
            *mut c_void,
            *const Guid,
            *const Guid,
            *mut *mut c_void,
        ) -> i32,
    }

    #[repr(C)]
    struct IShellItemArray {
        lp_vtbl: *const IShellItemArrayVtbl,
    }

    #[repr(C)]
    struct IUnknownVtbl {
        query_interface:
            unsafe extern "system" fn(*mut c_void, *const Guid, *mut *mut c_void) -> i32,
        add_ref: unsafe extern "system" fn(*mut c_void) -> u32,
        release: unsafe extern "system" fn(*mut c_void) -> u32,
    }

    #[repr(C)]
    struct IUnknownRaw {
        lp_vtbl: *const IUnknownVtbl,
    }

    #[link(name = "ole32")]
    extern "system" {
        fn OleInitialize(pv_reserved: *const c_void) -> i32;
        fn OleUninitialize();
    }

    #[link(name = "shell32")]
    extern "system" {
        fn ILCreateFromPathW(psz_path: *const u16) -> *mut c_void;
        fn ILFree(pidl: *mut c_void);
        fn SHDoDragDrop(
            hwnd: *mut c_void,
            pdata: *mut c_void,
            pdsrc: *mut c_void,
            dw_effect: u32,
            pdw_effect: *mut u32,
        ) -> i32;
    }

    type ShCreateItemArrayFromIdListsFn = unsafe extern "system" fn(
        cidl: u32,
        rgpidl: *const *const c_void,
        ppsi_item_array: *mut *mut IShellItemArray,
    ) -> i32;

    unsafe fn load_sh_create_item_array_fn() -> Result<ShCreateItemArrayFromIdListsFn, String> {
        use windows_sys::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
        let dll_name: Vec<u16> = "shell32.dll\0".encode_utf16().collect();
        let module = LoadLibraryW(dll_name.as_ptr());
        if module.is_null() {
            return Err("无法加载 shell32.dll".into());
        }
        let proc = GetProcAddress(module, b"SHCreateItemArrayFromIDLists\0".as_ptr());
        match proc {
            Some(f) => Ok(std::mem::transmute::<
                unsafe extern "system" fn() -> isize,
                ShCreateItemArrayFromIdListsFn,
            >(f)),
            None => Err("shell32.dll 未导出 SHCreateItemArrayFromIDLists".into()),
        }
    }

    struct PidlGuard(Vec<*mut c_void>);
    impl Drop for PidlGuard {
        fn drop(&mut self) {
            unsafe {
                for pidl in self.0.drain(..) {
                    if !pidl.is_null() {
                        ILFree(pidl);
                    }
                }
            }
        }
    }

    pub fn run_shell_drag_on_ui_thread(paths: &[PathBuf]) -> Result<NativeDragResult, String> {
        unsafe {
            let ole_hr = OleInitialize(ptr::null());
            let should_uninit = ole_hr >= 0;

            let result = (|| -> Result<NativeDragResult, String> {
                let mut pidls = PidlGuard(Vec::with_capacity(paths.len()));
                for p in paths {
                    let clean = clean_win32_path_string(p);
                    let wide: Vec<u16> = clean.encode_utf16().chain(std::iter::once(0)).collect();
                    let pidl = ILCreateFromPathW(wide.as_ptr());
                    if !pidl.is_null() {
                        pidls.0.push(pidl);
                    }
                }
                if pidls.0.is_empty() {
                    return Err("无法为目标文件创建 Windows Shell IDList".into());
                }
                let const_pidls: Vec<*const c_void> =
                    pidls.0.iter().map(|&p| p as *const c_void).collect();

                let create_item_array = load_sh_create_item_array_fn()?;
                let mut item_array: *mut IShellItemArray = ptr::null_mut();
                let hr_arr = create_item_array(
                    const_pidls.len() as u32,
                    const_pidls.as_ptr(),
                    &mut item_array,
                );
                if hr_arr < 0 || item_array.is_null() {
                    return Err(format!("创建 ShellItemArray 失败 (0x{hr_arr:08X})"));
                }

                let mut data_obj: *mut c_void = ptr::null_mut();
                let hr_bind = ((*(*item_array).lp_vtbl).bind_to_handler)(
                    item_array as *mut c_void,
                    ptr::null_mut(),
                    &BHID_DATA_OBJECT,
                    &IID_IDATA_OBJECT,
                    &mut data_obj,
                );
                ((*(*item_array).lp_vtbl).release)(item_array as *mut c_void);

                if hr_bind < 0 || data_obj.is_null() {
                    return Err(format!("绑定 Shell DataObject 失败 (0x{hr_bind:08X})"));
                }

                let mut effect: u32 = 0;
                let hr_drag = SHDoDragDrop(
                    ptr::null_mut(),
                    data_obj,
                    ptr::null_mut(),
                    DROPEFFECT_COPY | DROPEFFECT_LINK,
                    &mut effect,
                );

                let unk = data_obj as *mut IUnknownRaw;
                ((*(*unk).lp_vtbl).release)(data_obj);

                Ok(NativeDragResult {
                    started: true,
                    dropped: hr_drag == DRAGDROP_S_DROP && effect != 0,
                    file_count: const_pidls.len(),
                    effect,
                })
            })();

            if should_uninit {
                OleUninitialize();
            }
            result
        }
    }
}

#[tauri::command]
pub async fn start_native_file_drag(
    app: tauri::AppHandle,
    request: NativeDragRequest,
) -> Result<NativeDragResult, String> {
    let paths = {
        use tauri::Manager;
        let state = app.state::<AppState>();
        state.with_library(|db, base| resolve_drag_paths(db, base, &request))?
    };

    #[cfg(windows)]
    {
        let (tx, rx) = tokio::sync::oneshot::channel();
        app.run_on_main_thread(move || {
            let outcome = win32_drag::run_shell_drag_on_ui_thread(&paths);
            let _ = tx.send(outcome);
        })
        .map_err(|e| format!("调度主线程原生拖拽失败：{e}"))?;
        rx.await.map_err(|_| "原生文件拖拽通道已关闭".to_string())?
    }

    #[cfg(not(windows))]
    {
        let _ = paths;
        Err("当前操作系统暂不支持 Win32 Shell 原生文件拖出".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::params;
    use tempfile::tempdir;

    #[test]
    fn resolves_library_and_watch_folder_files_and_strips_extended_prefix() {
        assert_eq!(
            clean_win32_path_string(Path::new(r"\\?\D:\Assets\rock_albedo.png")),
            r"D:\Assets\rock_albedo.png"
        );
        assert_eq!(
            clean_win32_path_string(Path::new(r"\\?\UNC\NAS\Share\hero.fbx")),
            r"\\NAS\Share\hero.fbx"
        );

        let dir = tempdir().unwrap();
        let lib = dir.path().join("lib");
        let ext = dir.path().join("watch");
        std::fs::create_dir_all(lib.join("media")).unwrap();
        std::fs::create_dir_all(&ext).unwrap();

        let managed_file = lib.join("media/tex.png");
        let watch_file = ext.join("prop.fbx");
        std::fs::write(&managed_file, b"png").unwrap();
        std::fs::write(&watch_file, b"fbx").unwrap();

        let mut db = crate::db::open_database(&lib.join("library.db")).unwrap();
        let entry_id = uuid::Uuid::new_v4().to_string();
        let file_id = uuid::Uuid::new_v4().to_string();
        db.execute(
            "INSERT INTO media_entries(id, kind, name, primary_file_id, created_at, updated_at)
             VALUES(?1, 'image', 'Tex', ?2, 'now', 'now')",
            params![entry_id, file_id],
        )
        .unwrap();
        db.execute(
            "INSERT INTO media_files(id, entry_id, role, logical_path, original_name, rel_path, mime_type, file_size, checksum, created_at)
             VALUES(?1, ?2, 'main', 'tex.png', 'tex.png', 'media/tex.png', 'image/png', 3, 'sha', 'now')",
            params![file_id, entry_id],
        )
        .unwrap();

        let wf =
            crate::watch_folders::add(&db, &lib, &ext.to_string_lossy(), Some("Watch")).unwrap();
        crate::watch_folders::scan(&mut db, &wf.id).unwrap();
        let wf_files = crate::watch_folders::list_files(&db, &wf.id, "", None, 0, 10).unwrap();
        assert_eq!(wf_files.len(), 1);

        let paths = resolve_drag_paths(
            &db,
            &lib,
            &NativeDragRequest {
                entry_ids: Some(vec![entry_id]),
                asset_ids: None,
                watch_file_ids: Some(vec![wf_files[0].id.clone()]),
            },
        )
        .unwrap();
        assert_eq!(paths.len(), 2);
    }
}
