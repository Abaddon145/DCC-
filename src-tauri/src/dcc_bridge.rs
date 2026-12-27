use crate::state::AppState;
use serde::{Deserialize, Serialize};
use std::{
    io::Write,
    net::{SocketAddr, TcpStream},
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::State;

pub const BLENDER_LIVE_LINK_PORT: u16 = 24881;
pub const UNREAL_LIVE_LINK_PORT: u16 = 24882;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledDccApp {
    pub kind: String,
    pub name: String,
    pub executable: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BridgeTransferResult {
    pub target: String,
    pub copied_files: Vec<String>,
    pub script_path: Option<String>,
    pub message: String,
}

#[allow(dead_code)]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum PbrSlot {
    BaseColor,
    Normal,
    Orm,
    Roughness,
    Metallic,
    AmbientOcclusion,
    Emissive,
    Height,
}

#[allow(dead_code)]
pub fn detect_pbr_slot(filename: &str) -> Option<PbrSlot> {
    let stem = Path::new(filename)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(filename)
        .to_ascii_lowercase();
    let tokens: Vec<&str> = stem
        .split(|c: char| !c.is_ascii_alphanumeric())
        .filter(|t| !t.is_empty())
        .collect();
    let last = tokens.last().copied().unwrap_or("");
    let has = |candidates: &[&str]| {
        candidates
            .iter()
            .any(|c| last == *c || tokens.iter().rev().take(2).any(|t| t == c))
    };

    if has(&["orm", "arm", "rma", "occlusionroughnessmetallic"]) {
        Some(PbrSlot::Orm)
    } else if has(&["normal", "nrm", "nor", "norm", "normaldx", "normalgl"]) {
        Some(PbrSlot::Normal)
    } else if has(&[
        "basecolor",
        "albedo",
        "diffuse",
        "color",
        "col",
        "bc",
        "diff",
    ]) {
        Some(PbrSlot::BaseColor)
    } else if has(&["roughness", "rough", "rgh"]) {
        Some(PbrSlot::Roughness)
    } else if has(&["metallic", "metalness", "metal", "mtl"]) {
        Some(PbrSlot::Metallic)
    } else if has(&["ao", "ambientocclusion", "occlusion", "occ"]) {
        Some(PbrSlot::AmbientOcclusion)
    } else if has(&["emissive", "emission", "emit"]) {
        Some(PbrSlot::Emissive)
    } else if has(&["height", "disp", "displacement", "bump"]) {
        Some(PbrSlot::Height)
    } else {
        None
    }
}

pub fn infer_pbr_material_name(files: &[PathBuf]) -> String {
    for path in files {
        let ext = path
            .extension()
            .and_then(|e| e.to_str())
            .unwrap_or_default()
            .to_ascii_lowercase();
        if !matches!(
            ext.as_str(),
            "png" | "jpg" | "jpeg" | "tga" | "webp" | "tif" | "tiff" | "exr" | "hdr"
        ) {
            continue;
        }
        let stem = path
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or("Material");
        let parts: Vec<&str> = stem
            .split(['_', '-', ' '])
            .filter(|s| !s.is_empty())
            .collect();
        if parts.len() >= 2 {
            let prefix = parts[..parts.len() - 1].join("_");
            let clean: String = prefix
                .chars()
                .filter(|c| c.is_ascii_alphanumeric() || *c == '_')
                .collect();
            if !clean.is_empty() {
                return clean;
            }
        }
    }
    "DCCLibrary_Mat".into()
}

pub fn detect_installed_dcc_apps() -> Vec<InstalledDccApp> {
    let mut apps = Vec::new();
    let program_files = [
        std::env::var_os("ProgramFiles").map(PathBuf::from),
        std::env::var_os("ProgramFiles(x86)").map(PathBuf::from),
    ];
    for root in program_files.into_iter().flatten() {
        let epic = root.join("Epic Games");
        if let Ok(entries) = std::fs::read_dir(&epic) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if name.starts_with("UE_") {
                    let editor = entry
                        .path()
                        .join("Engine")
                        .join("Binaries")
                        .join("Win64")
                        .join("UnrealEditor.exe");
                    if editor.is_file() {
                        apps.push(InstalledDccApp {
                            kind: "unreal".into(),
                            name: format!("Unreal Engine {}", name.trim_start_matches("UE_")),
                            executable: editor.to_string_lossy().to_string(),
                        });
                    }
                }
            }
        }
        let blender_root = root.join("Blender Foundation");
        if let Ok(entries) = std::fs::read_dir(&blender_root) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                let exe = entry.path().join("blender.exe");
                if exe.is_file() {
                    apps.push(InstalledDccApp {
                        kind: "blender".into(),
                        name,
                        executable: exe.to_string_lossy().to_string(),
                    });
                }
            }
        }
    }
    apps.sort_by(|a, b| b.name.cmp(&a.name));
    apps
}

#[allow(dead_code)]
pub fn generate_unreal_import_script(files: &[PathBuf], destination_game_path: &str) -> String {
    generate_unreal_import_script_with_options(files, destination_game_path, true)
}

pub fn generate_unreal_import_script_with_options(
    files: &[PathBuf],
    destination_game_path: &str,
    auto_build_pbr: bool,
) -> String {
    let dest = if destination_game_path.starts_with("/Game/") {
        destination_game_path
    } else {
        "/Game/DCCLibrary"
    };
    let paths_json = serde_json::to_string(
        &files
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect::<Vec<_>>(),
    )
    .unwrap_or_else(|_| "[]".into());
    let mat_name = format!("M_{}", infer_pbr_material_name(files));
    let build_flag = if auto_build_pbr { "True" } else { "False" };

    format!(
        r#"# Generated by 栈藏 · DCC 素材库 v2.0 (Unreal Engine 5 Auto-PBR Bridge)
import os
import unreal

files = {paths_json}
dest_path = {dest:?}
auto_build_pbr = {build_flag}
material_name = {mat_name:?}

asset_tools = unreal.AssetToolsHelpers.get_asset_tools()
tasks = []
for src in files:
    task = unreal.AssetImportTask()
    task.filename = src
    task.destination_path = dest_path
    task.automated = True
    task.replace_existing = False
    task.save = True
    tasks.append(task)

imported_objects = []
if tasks:
    asset_tools.import_asset_tasks(tasks)
    for t in tasks:
        for p in t.imported_object_paths:
            obj = unreal.EditorAssetLibrary.load_asset(p)
            if obj:
                imported_objects.append((os.path.basename(t.filename).lower(), obj))
    unreal.log(f"[DCCLibrary] Imported {{len(tasks)}} asset(s) to {{dest_path}}")

def match_slot(fname):
    stem = os.path.splitext(fname)[0].lower()
    parts = [p for p in stem.replace("-", "_").replace(" ", "_").split("_") if p]
    tail = parts[-1] if parts else ""
    if tail in ("orm", "arm", "rma"): return "orm"
    if tail in ("normal", "nrm", "nor", "norm", "normaldx", "normalgl"): return "normal"
    if tail in ("basecolor", "albedo", "diffuse", "color", "col", "bc"): return "basecolor"
    if tail in ("roughness", "rough", "rgh"): return "roughness"
    if tail in ("metallic", "metalness", "metal", "mtl"): return "metallic"
    if tail in ("ao", "ambientocclusion", "occlusion"): return "ao"
    if tail in ("emissive", "emission", "emit"): return "emissive"
    return None

textures = {{}}
for fname, obj in imported_objects:
    if isinstance(obj, unreal.Texture2D):
        slot = match_slot(fname)
        if slot and slot not in textures:
            textures[slot] = obj

if auto_build_pbr and textures:
    mel = unreal.MaterialEditingLibrary
    mat_path = f"{{dest_path}}/{{material_name}}"
    mat = unreal.EditorAssetLibrary.load_asset(mat_path)
    if not mat:
        mat = asset_tools.create_asset(material_name, dest_path, unreal.Material, unreal.MaterialFactoryNew())
    if mat:
        mel.delete_all_material_expressions(mat)
        y_cursor = -320
        def add_tex_node(tex, linear=False, is_normal=False, is_masks=False):
            global y_cursor
            if is_normal:
                tex.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_NORMALMAP)
                tex.set_editor_property("srgb", False)
            elif is_masks:
                tex.set_editor_property("compression_settings", unreal.TextureCompressionSettings.TC_MASKS)
                tex.set_editor_property("srgb", False)
            elif linear:
                tex.set_editor_property("srgb", False)
            node = mel.create_material_expression(mat, unreal.MaterialExpressionTextureSample, -460, y_cursor)
            node.texture = tex
            if is_normal:
                node.sampler_type = unreal.MaterialSamplerType.SAMPLERTYPE_NORMAL
            elif is_masks:
                node.sampler_type = unreal.MaterialSamplerType.SAMPLERTYPE_MASKS
            elif linear:
                node.sampler_type = unreal.MaterialSamplerType.SAMPLERTYPE_LINEAR_COLOR
            y_cursor += 220
            return node

        if "basecolor" in textures:
            n = add_tex_node(textures["basecolor"])
            mel.connect_material_property(n, "RGB", unreal.MaterialProperty.MP_BASE_COLOR)
        if "normal" in textures:
            n = add_tex_node(textures["normal"], is_normal=True)
            mel.connect_material_property(n, "RGB", unreal.MaterialProperty.MP_NORMAL)
        if "orm" in textures:
            n = add_tex_node(textures["orm"], is_masks=True)
            mel.connect_material_property(n, "R", unreal.MaterialProperty.MP_AMBIENT_OCCLUSION)
            mel.connect_material_property(n, "G", unreal.MaterialProperty.MP_ROUGHNESS)
            mel.connect_material_property(n, "B", unreal.MaterialProperty.MP_METALLIC)
        else:
            if "ao" in textures:
                n = add_tex_node(textures["ao"], linear=True)
                mel.connect_material_property(n, "R", unreal.MaterialProperty.MP_AMBIENT_OCCLUSION)
            if "roughness" in textures:
                n = add_tex_node(textures["roughness"], linear=True)
                mel.connect_material_property(n, "R", unreal.MaterialProperty.MP_ROUGHNESS)
            if "metallic" in textures:
                n = add_tex_node(textures["metallic"], linear=True)
                mel.connect_material_property(n, "R", unreal.MaterialProperty.MP_METALLIC)
        if "emissive" in textures:
            n = add_tex_node(textures["emissive"])
            mel.connect_material_property(n, "RGB", unreal.MaterialProperty.MP_EMISSIVE_COLOR)

        mel.recompile_material(mat)
        unreal.EditorAssetLibrary.save_loaded_asset(mat)
        unreal.log(f"[DCCLibrary] Assembled UE5 PBR Material: {{mat_path}}")
"#
    )
}

#[allow(dead_code)]
pub fn generate_blender_import_script(files: &[PathBuf]) -> String {
    generate_blender_import_script_with_options(files, true)
}

pub fn generate_blender_import_script_with_options(
    files: &[PathBuf],
    auto_build_pbr: bool,
) -> String {
    let paths_json = serde_json::to_string(
        &files
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect::<Vec<_>>(),
    )
    .unwrap_or_else(|_| "[]".into());
    let mat_name = format!("M_{}", infer_pbr_material_name(files));
    let build_flag = if auto_build_pbr { "True" } else { "False" };

    format!(
        r#"# Generated by 栈藏 · DCC 素材库 v2.0 (Blender Principled BSDF Auto-PBR Bridge)
import os
import bpy

files = {paths_json}
auto_build_pbr = {build_flag}
material_name = {mat_name:?}

imported_images = []
before_objs = set(bpy.data.objects)

for path in files:
    if not os.path.isfile(path):
        continue
    ext = os.path.splitext(path)[1].lower()
    if ext == ".fbx":
        bpy.ops.import_scene.fbx(filepath=path)
    elif ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=path)
    elif ext == ".obj":
        if hasattr(bpy.ops.wm, "obj_import"):
            bpy.ops.wm.obj_import(filepath=path)
        else:
            bpy.ops.import_scene.obj(filepath=path)
    elif ext == ".stl":
        if hasattr(bpy.ops.wm, "stl_import"):
            bpy.ops.wm.stl_import(filepath=path)
    elif ext == ".blend":
        with bpy.data.libraries.load(path, link=False) as (data_from, data_to):
            data_to.objects = data_from.objects
        for obj in data_to.objects:
            if obj is not None:
                bpy.context.collection.objects.link(obj)
    elif ext in (".png", ".jpg", ".jpeg", ".webp", ".tga", ".hdr", ".exr", ".tif", ".tiff", ".psd"):
        img = bpy.data.images.load(path, check_existing=True)
        imported_images.append((os.path.basename(path).lower(), img))

new_meshes = [o for o in (set(bpy.data.objects) - before_objs) if o.type == "MESH"]

def match_slot(fname):
    stem = os.path.splitext(fname)[0].lower()
    parts = [p for p in stem.replace("-", "_").replace(" ", "_").split("_") if p]
    tail = parts[-1] if parts else ""
    if tail in ("orm", "arm", "rma"): return "orm"
    if tail in ("normal", "nrm", "nor", "norm", "normaldx", "normalgl"): return "normal"
    if tail in ("basecolor", "albedo", "diffuse", "color", "col", "bc"): return "basecolor"
    if tail in ("roughness", "rough", "rgh"): return "roughness"
    if tail in ("metallic", "metalness", "metal", "mtl"): return "metallic"
    if tail in ("ao", "ambientocclusion", "occlusion"): return "ao"
    if tail in ("emissive", "emission", "emit"): return "emissive"
    return None

slots = {{}}
for fname, img in imported_images:
    s = match_slot(fname)
    if s and s not in slots:
        slots[s] = img

if auto_build_pbr and slots:
    mat = bpy.data.materials.new(name=material_name)
    mat.use_nodes = True
    nt = mat.node_tree
    nodes = nt.nodes
    links = nt.links
    bsdf = next((n for n in nodes if n.type == "BSDF_PRINCIPLED"), None)
    if bsdf:
        coord = nodes.new("ShaderNodeTexCoord")
        coord.location = (-1050, 0)
        mapping = nodes.new("ShaderNodeMapping")
        mapping.location = (-840, 0)
        links.new(coord.outputs["UV"], mapping.inputs["Vector"])

        y_pos = 340
        def tex_node(image, non_color=False):
            global y_pos
            n = nodes.new("ShaderNodeTexImage")
            n.image = image
            n.location = (-560, y_pos)
            if non_color:
                try:
                    image.colorspace_settings.name = "Non-Color"
                except Exception:
                    pass
            links.new(mapping.outputs["Vector"], n.inputs["Vector"])
            y_pos -= 260
            return n

        if "basecolor" in slots:
            n = tex_node(slots["basecolor"], non_color=False)
            links.new(n.outputs["Color"], bsdf.inputs["Base Color"])

        if "orm" in slots:
            n = tex_node(slots["orm"], non_color=True)
            sep = nodes.new("ShaderNodeSeparateColor" if "ShaderNodeSeparateColor" in dir(bpy.types) else "ShaderNodeSeparateRGB")
            sep.location = (-260, n.location.y)
            links.new(n.outputs["Color"], sep.inputs[0])
            links.new(sep.outputs[1], bsdf.inputs["Roughness"])
            links.new(sep.outputs[2], bsdf.inputs["Metallic"])
        else:
            if "roughness" in slots:
                n = tex_node(slots["roughness"], non_color=True)
                links.new(n.outputs["Color"], bsdf.inputs["Roughness"])
            if "metallic" in slots:
                n = tex_node(slots["metallic"], non_color=True)
                links.new(n.outputs["Color"], bsdf.inputs["Metallic"])

        if "normal" in slots:
            n = tex_node(slots["normal"], non_color=True)
            nmap = nodes.new("ShaderNodeNormalMap")
            nmap.location = (-240, n.location.y)
            links.new(n.outputs["Color"], nmap.inputs["Color"])
            links.new(nmap.outputs["Normal"], bsdf.inputs["Normal"])

        if "emissive" in slots:
            n = tex_node(slots["emissive"], non_color=False)
            em_input = "Emission Color" if "Emission Color" in bsdf.inputs else "Emission"
            if em_input in bsdf.inputs:
                links.new(n.outputs["Color"], bsdf.inputs[em_input])

        targets = new_meshes if new_meshes else ([bpy.context.active_object] if bpy.context.active_object and bpy.context.active_object.type == "MESH" else [])
        for mesh_obj in targets:
            if mesh_obj.data.materials:
                mesh_obj.data.materials[0] = mat
            else:
                mesh_obj.data.materials.append(mat)
"#
    )
}

pub fn generate_blender_livelink_addon_source(port: u16) -> String {
    format!(
        r#"bl_info = {{
    "name": "栈藏 · DCC 素材库 Live-Link 实时桥接",
    "author": "DCC Asset Library",
    "version": (2, 0, 0),
    "blender": (3, 6, 0),
    "location": "View3D > Sidebar > 栈藏 Live-Link",
    "description": "监听本机回环端口 (127.0.0.1:{port})，一键从栈藏实时接收 3D 模型与自动组装 PBR 材质节点树",
    "category": "Import-Export",
}}

import json
import queue
import socket
import threading
import bpy

_TASK_QUEUE = queue.Queue()
_SERVER_SOCKET = None
_RUNNING = False

def _socket_worker():
    global _SERVER_SOCKET, _RUNNING
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", {port}))
    srv.listen(4)
    srv.settimeout(1.0)
    _SERVER_SOCKET = srv
    while _RUNNING:
        try:
            conn, _ = srv.accept()
            with conn:
                chunks = []
                while True:
                    data = conn.recv(65536)
                    if not data:
                        break
                    chunks.append(data)
                payload = json.loads(b"".join(chunks).decode("utf-8"))
                _TASK_QUEUE.put(payload)
                conn.sendall(b'{{"ok":true}}')
        except socket.timeout:
            continue
        except Exception as exc:
            print("[DCCLibrary Live-Link]", exc)
    try:
        srv.close()
    except Exception:
        pass

def _pump_queue():
    while not _TASK_QUEUE.empty():
        payload = _TASK_QUEUE.get_nowait()
        script = payload.get("script", "")
        if script:
            try:
                exec(compile(script, "<dcc_library_livelink>", "exec"), {{"__name__": "__main__"}})
            except Exception as exc:
                print("[DCCLibrary Live-Link Exec Error]", exc)
    return 0.35 if _RUNNING else None

def register():
    global _RUNNING
    _RUNNING = True
    t = threading.Thread(target=_socket_worker, daemon=True)
    t.start()
    if not bpy.app.timers.is_registered(_pump_queue):
        bpy.app.timers.register(_pump_queue)
    print("[DCCLibrary] Blender Live-Link listening on 127.0.0.1:{port}")

def unregister():
    global _RUNNING
    _RUNNING = False
    if bpy.app.timers.is_registered(_pump_queue):
        bpy.app.timers.unregister(_pump_queue)
"#,
    )
}

pub fn generate_unreal_livelink_listener_source(port: u16) -> String {
    format!(
        r#"# 栈藏 · DCC 素材库 UE5 Editor Live-Link 实时桥接监听脚本
# 使用方式：在 UE5 编辑器 Tools -> Execute Python Script 运行一次（或放入 Content/Python/init_unreal.py）
import json
import queue
import socket
import threading
import unreal

_QUEUE = queue.Queue()
_RUNNING = True

def _worker():
    srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
    srv.bind(("127.0.0.1", {port}))
    srv.listen(4)
    srv.settimeout(1.0)
    while _RUNNING:
        try:
            conn, _ = srv.accept()
            with conn:
                chunks = []
                while True:
                    buf = conn.recv(65536)
                    if not buf:
                        break
                    chunks.append(buf)
                payload = json.loads(b"".join(chunks).decode("utf-8"))
                _QUEUE.put(payload)
                conn.sendall(b'{{"ok":true}}')
        except socket.timeout:
            continue
        except Exception as exc:
            unreal.log_warning(f"[DCCLibrary Live-Link] {{exc}}")

def _on_slate_tick(_delta_seconds):
    while not _QUEUE.empty():
        payload = _QUEUE.get_nowait()
        script = payload.get("script", "")
        if script:
            try:
                exec(compile(script, "<dcc_ue_livelink>", "exec"), {{"__name__": "__main__"}})
            except Exception as exc:
                unreal.log_error(f"[DCCLibrary Live-Link Exec Error] {{exc}}")

threading.Thread(target=_worker, daemon=True).start()
unreal.register_slate_post_tick_callback(_on_slate_tick)
unreal.log("[DCCLibrary] UE5 Live-Link listening on 127.0.0.1:{port}")
"#,
    )
}

fn safe_dest_filename(path: &Path) -> String {
    path.file_name()
        .and_then(|v| v.to_str())
        .unwrap_or("asset.bin")
        .replace(['<', '>', ':', '"', '/', '\\', '|', '?', '*'], "_")
}

#[allow(dead_code)]
pub fn send_files_to_ue_project(
    uproject_path: &Path,
    files: &[PathBuf],
    subfolder: &str,
) -> Result<BridgeTransferResult, String> {
    send_files_to_ue_project_with_options(uproject_path, files, subfolder, true)
}

pub fn send_files_to_ue_project_with_options(
    uproject_path: &Path,
    files: &[PathBuf],
    subfolder: &str,
    auto_build_pbr: bool,
) -> Result<BridgeTransferResult, String> {
    if !uproject_path.is_file()
        || uproject_path
            .extension()
            .and_then(|e| e.to_str())
            .is_none_or(|e| !e.eq_ignore_ascii_case("uproject"))
    {
        return Err("请选择有效的 .uproject 虚幻工程文件".into());
    }
    let project_root = uproject_path.parent().ok_or("无法解析 UE 工程目录")?;
    let clean_sub = subfolder
        .trim()
        .trim_matches(|c| c == '/' || c == '\\')
        .replace("..", "");
    let sub = if clean_sub.is_empty() {
        "DCCLibrary"
    } else {
        clean_sub.as_str()
    };
    let target_dir = project_root.join("Content").join(sub);
    std::fs::create_dir_all(&target_dir).map_err(|e| format!("无法创建 UE Content 目录：{e}"))?;

    let mut copied_files = Vec::new();
    let mut copied_paths = Vec::new();
    for src in files {
        if !src.is_file() {
            continue;
        }
        let name = safe_dest_filename(src);
        let mut dest = target_dir.join(&name);
        if dest.exists() {
            let stem = dest
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("asset")
                .to_string();
            let ext = dest
                .extension()
                .and_then(|s| s.to_str())
                .map(|s| format!(".{s}"))
                .unwrap_or_default();
            dest = target_dir.join(format!(
                "{stem}_{}{ext}",
                &uuid::Uuid::new_v4().simple().to_string()[..6]
            ));
        }
        std::fs::copy(src, &dest).map_err(|e| format!("复制文件到 UE 工程失败：{e}"))?;
        copied_files.push(dest.to_string_lossy().to_string());
        copied_paths.push(dest);
    }
    if copied_files.is_empty() {
        return Err("没有可发送的有效本地文件".into());
    }
    let script = generate_unreal_import_script_with_options(
        &copied_paths,
        &format!("/Game/{sub}"),
        auto_build_pbr,
    );
    let script_path = target_dir.join("import_from_dcc_library.py");
    let _ = std::fs::write(&script_path, script);
    Ok(BridgeTransferResult {
        target: target_dir.to_string_lossy().to_string(),
        copied_files: copied_files.clone(),
        script_path: Some(script_path.to_string_lossy().to_string()),
        message: format!(
            "已安全复制 {} 个文件到 UE 工程 Content/{sub}，并生成{} Python 脚本",
            copied_files.len(),
            if auto_build_pbr {
                "含自动连 PBR 材质的"
            } else {
                "导入"
            }
        ),
    })
}

fn resolve_media_entry_files(
    state: &AppState,
    entry_ids: &[String],
) -> Result<Vec<PathBuf>, String> {
    state.with_library(|db, base| {
        let mut out = Vec::new();
        for id in entry_ids {
            let rel: Option<String> = db
                .query_row(
                    "SELECT f.rel_path FROM media_entries e JOIN media_files f ON f.id=e.primary_file_id WHERE e.id=?1 AND e.deleted_at IS NULL",
                    [id],
                    |r| r.get(0),
                )
                .ok();
            if let Some(rel) = rel {
                if let Ok(path) = crate::media::safe_relative(base, &rel) {
                    if path.is_file() {
                        out.push(path);
                    }
                }
            }
        }
        Ok(out)
    })
}

#[tauri::command]
pub fn list_installed_dcc_apps() -> Vec<InstalledDccApp> {
    detect_installed_dcc_apps()
}

#[tauri::command]
pub fn send_media_to_ue_project(
    state: State<AppState>,
    entry_ids: Vec<String>,
    uproject_path: String,
    subfolder: Option<String>,
    auto_build_pbr: Option<bool>,
) -> Result<BridgeTransferResult, String> {
    let files = resolve_media_entry_files(&state, &entry_ids)?;
    send_files_to_ue_project_with_options(
        Path::new(&uproject_path),
        &files,
        subfolder.as_deref().unwrap_or("DCCLibrary"),
        auto_build_pbr.unwrap_or(true),
    )
}

#[tauri::command]
pub fn export_blender_bridge_script(
    state: State<AppState>,
    entry_ids: Vec<String>,
    launch_blender: Option<bool>,
    blender_executable: Option<String>,
    auto_build_pbr: Option<bool>,
) -> Result<BridgeTransferResult, String> {
    let files = resolve_media_entry_files(&state, &entry_ids)?;
    if files.is_empty() {
        return Err("未找到可发送到 Blender 的有效媒体文件".into());
    }
    let build_pbr = auto_build_pbr.unwrap_or(true);
    let script = generate_blender_import_script_with_options(&files, build_pbr);
    let script_dir =
        state.with_active_mut(|a| Ok(a.base_dir.join(".dcc").join("runtime").join("bridge")))?;
    std::fs::create_dir_all(&script_dir).map_err(|e| e.to_string())?;
    let script_path = script_dir.join(format!(
        "blender_import_{}.py",
        &uuid::Uuid::new_v4().simple().to_string()[..8]
    ));
    std::fs::write(&script_path, script).map_err(|e| format!("写入 Blender 桥接脚本失败：{e}"))?;

    if launch_blender.unwrap_or(false) {
        let exe = blender_executable
            .filter(|s| !s.trim().is_empty())
            .or_else(|| {
                detect_installed_dcc_apps()
                    .into_iter()
                    .find(|a| a.kind == "blender")
                    .map(|a| a.executable)
            })
            .ok_or("未检测到本机安装的 Blender，已生成桥接脚本供手动运行")?;
        std::process::Command::new(&exe)
            .arg("--python")
            .arg(&script_path)
            .spawn()
            .map_err(|e| format!("启动 Blender 失败：{e}"))?;
        return Ok(BridgeTransferResult {
            target: exe,
            copied_files: files
                .iter()
                .map(|p| p.to_string_lossy().to_string())
                .collect(),
            script_path: Some(script_path.to_string_lossy().to_string()),
            message: format!(
                "已启动 Blender 并自动载入 {} 个资产{}",
                files.len(),
                if build_pbr {
                    "（自动搭建 Principled BSDF 节点）"
                } else {
                    ""
                }
            ),
        });
    }

    Ok(BridgeTransferResult {
        target: "blender".into(),
        copied_files: files
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        script_path: Some(script_path.to_string_lossy().to_string()),
        message: format!(
            "已生成 Blender {}脚本（包含 {} 个资产）",
            if build_pbr {
                "PBR 自动材质导入"
            } else {
                "导入"
            },
            files.len()
        ),
    })
}

#[tauri::command]
pub fn export_dcc_livelink_plugin(
    state: State<AppState>,
    target: String,
    destination_dir: Option<String>,
) -> Result<BridgeTransferResult, String> {
    let dir = match destination_dir
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        Some(custom) => PathBuf::from(custom),
        None => state
            .with_active_mut(|a| Ok(a.base_dir.join(".dcc").join("runtime").join("livelink")))?,
    };
    std::fs::create_dir_all(&dir).map_err(|e| format!("无法创建插件输出目录：{e}"))?;

    let (filename, content, label) = if target.eq_ignore_ascii_case("unreal") {
        (
            "dcc_library_livelink_ue5.py",
            generate_unreal_livelink_listener_source(UNREAL_LIVE_LINK_PORT),
            format!("UE5 Live-Link 监听脚本 (端口 {UNREAL_LIVE_LINK_PORT})"),
        )
    } else {
        (
            "dcc_library_livelink_blender.py",
            generate_blender_livelink_addon_source(BLENDER_LIVE_LINK_PORT),
            format!("Blender Live-Link 插件 (端口 {BLENDER_LIVE_LINK_PORT})"),
        )
    };

    let out_path = dir.join(filename);
    std::fs::write(&out_path, content).map_err(|e| format!("写入 Live-Link 插件失败：{e}"))?;
    Ok(BridgeTransferResult {
        target: target.clone(),
        copied_files: vec![out_path.to_string_lossy().to_string()],
        script_path: Some(out_path.to_string_lossy().to_string()),
        message: format!("已导出 {label}，在编辑器中加载启用后即可零切窗实时推送资产"),
    })
}

#[tauri::command]
pub fn send_dcc_livelink(
    state: State<AppState>,
    target: String,
    entry_ids: Vec<String>,
    subfolder: Option<String>,
    auto_build_pbr: Option<bool>,
    port: Option<u16>,
) -> Result<BridgeTransferResult, String> {
    let files = resolve_media_entry_files(&state, &entry_ids)?;
    if files.is_empty() {
        return Err("请先选择至少 1 个待推送的本地媒体文件".into());
    }
    let build_pbr = auto_build_pbr.unwrap_or(true);
    let is_ue = target.eq_ignore_ascii_case("unreal");
    let target_port = port.unwrap_or(if is_ue {
        UNREAL_LIVE_LINK_PORT
    } else {
        BLENDER_LIVE_LINK_PORT
    });
    let clean_files: Vec<PathBuf> = files
        .iter()
        .map(|p| PathBuf::from(crate::native_drag::clean_win32_path_string(p)))
        .collect();

    let script = if is_ue {
        let sub = subfolder
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("DCCLibrary");
        generate_unreal_import_script_with_options(&clean_files, &format!("/Game/{sub}"), build_pbr)
    } else {
        generate_blender_import_script_with_options(&clean_files, build_pbr)
    };

    let payload = serde_json::to_vec(&serde_json::json!({
        "source": "DCCAssetLibrary",
        "version": "2.0.0",
        "target": target,
        "autoBuildPbr": build_pbr,
        "files": clean_files.iter().map(|p| p.to_string_lossy().to_string()).collect::<Vec<_>>(),
        "script": script,
    }))
    .map_err(|e| e.to_string())?;

    let addr = SocketAddr::from(([127, 0, 0, 1], target_port));
    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_millis(850)).map_err(|_| {
        format!(
            "未检测到正在监听 127.0.0.1:{target_port} 的 {} Live-Link 插件。请先导出并在编辑器中启用 Live-Link 监听脚本",
            if is_ue { "Unreal Engine 5" } else { "Blender" }
        )
    })?;
    let _ = stream.set_write_timeout(Some(Duration::from_secs(3)));
    stream
        .write_all(&payload)
        .map_err(|e| format!("发送 Live-Link 数据失败：{e}"))?;
    let _ = stream.shutdown(std::net::Shutdown::Write);

    Ok(BridgeTransferResult {
        target: format!("127.0.0.1:{target_port}"),
        copied_files: clean_files
            .iter()
            .map(|p| p.to_string_lossy().to_string())
            .collect(),
        script_path: None,
        message: format!(
            "⚡ Live-Link 已实时推送 {} 个资产至 {} ({})",
            clean_files.len(),
            if is_ue { "Unreal Engine 5" } else { "Blender" },
            if build_pbr {
                "含自动 PBR 材质连线"
            } else {
                "原始资产导入"
            }
        ),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn generates_ue_and_blender_pbr_scripts_and_copies_safely_without_overwrite() {
        let dir = tempfile::tempdir().unwrap();
        let uproj = dir.path().join("MyGame.uproject");
        std::fs::write(&uproj, "{}").unwrap();
        let src_mesh = dir.path().join("rock.fbx");
        let src_albedo = dir.path().join("T_Cliff_Albedo.png");
        let src_normal = dir.path().join("T_Cliff_Normal.png");
        let src_orm = dir.path().join("T_Cliff_ORM.png");
        std::fs::write(&src_mesh, b"fbx-data").unwrap();
        std::fs::write(&src_albedo, b"png").unwrap();
        std::fs::write(&src_normal, b"png").unwrap();
        std::fs::write(&src_orm, b"png").unwrap();

        assert_eq!(
            detect_pbr_slot("T_Cliff_Albedo.png"),
            Some(PbrSlot::BaseColor)
        );
        assert_eq!(detect_pbr_slot("T_Cliff_Normal.png"), Some(PbrSlot::Normal));
        assert_eq!(detect_pbr_slot("T_Cliff_ORM.png"), Some(PbrSlot::Orm));

        let files = vec![
            src_mesh.clone(),
            src_albedo.clone(),
            src_normal.clone(),
            src_orm.clone(),
        ];
        let first = send_files_to_ue_project(&uproj, &files, "Imported").unwrap();
        assert_eq!(first.copied_files.len(), 4);
        let ue_py = std::fs::read_to_string(first.script_path.as_ref().unwrap()).unwrap();
        assert!(ue_py.contains("MaterialEditingLibrary"));
        assert!(ue_py.contains("MP_BASE_COLOR"));
        assert!(ue_py.contains("MP_NORMAL"));

        // Second copy must not overwrite first
        let second = send_files_to_ue_project(&uproj, &[src_mesh.clone()], "Imported").unwrap();
        assert_ne!(first.copied_files[0], second.copied_files[0]);

        let blender_py = generate_blender_import_script(&files);
        assert!(blender_py.contains("import_scene.fbx"));
        assert!(blender_py.contains("BSDF_PRINCIPLED"));
        assert!(blender_py.contains("ShaderNodeNormalMap"));
    }
}
