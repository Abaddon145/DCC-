import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { FBXLoader } from "three/examples/jsm/loaders/FBXLoader.js";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import { MTLLoader } from "three/examples/jsm/loaders/MTLLoader.js";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { assetMediaUrl } from "../lib/api";
import type { AssetMedia } from "../types";

type Capture = () => Promise<Uint8Array>;
export type RenderChannel = "pbr" | "clay" | "normal" | "unlit" | "uv";
export type CameraPreset = "iso" | "front" | "side" | "top";

export interface ModelSceneStats {
  triangles: number;
  vertices: number;
  materials: number;
  bones: number;
  dimensions: [number, number, number];
}

interface ModelViewerProps {
  media?: AssetMedia;
  sourceUrl?: string;
  sourceName?: string;
  thumbnailMode?: boolean;
  onReady?: (capture: Capture) => void;
  onError?: (message: string) => void;
  onSaveCover?: (bytes: Uint8Array) => Promise<void>;
}

export function resolveModelResource(baseUrl: string, relative: string): string | null {
  const path = relative.trim().replace(/\\/g, "/");
  if (!path || path.startsWith("/") || path.split("/").includes("..") || /^[a-z][a-z\d+.-]*:/i.test(path)) return null;
  try {
    const url = new URL(path, baseUrl);
    const base = new URL(baseUrl);
    const directory = base.pathname.slice(0, base.pathname.lastIndexOf("/") + 1);
    return url.origin === base.origin && url.pathname.startsWith(directory) ? url.href : null;
  } catch { return null; }
}

export function objMaterialPaths(contents: string): string[] {
  return contents.split(/\r?\n/).map(line => line.trim()).filter(line => /^mtllib\s+/i.test(line))
    .map(line => line.replace(/^mtllib\s+/i, "").trim()).filter(Boolean);
}

export function computeModelSceneStats(object: THREE.Object3D): ModelSceneStats {
  let triangles = 0;
  let vertices = 0;
  let bones = 0;
  const materials = new Set<THREE.Material>();
  object.traverse(child => {
    if ((child as THREE.Bone).isBone) bones += 1;
    if (!(child instanceof THREE.Mesh)) return;
    const geo = child.geometry;
    if (geo) {
      const pos = geo.getAttribute("position");
      if (pos) vertices += pos.count;
      if (geo.index) triangles += Math.floor(geo.index.count / 3);
      else if (pos) triangles += Math.floor(pos.count / 3);
    }
    const mats = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of mats) if (m) materials.add(m);
  });
  const size = new THREE.Box3().setFromObject(object).getSize(new THREE.Vector3());
  const safe = (n: number) => (Number.isFinite(n) ? Number(n.toFixed(2)) : 0);
  return {
    triangles,
    vertices,
    materials: materials.size,
    bones,
    dimensions: [safe(size.x), safe(size.y), safe(size.z)],
  };
}

function createUvCheckerTexture(): THREE.DataTexture {
  const cells = 16;
  const data = new Uint8Array(cells * cells * 4);
  for (let y = 0; y < cells; y++) {
    for (let x = 0; x < cells; x++) {
      const idx = (y * cells + x) * 4;
      const dark = (x + y) % 2 === 0;
      const accent = (x % 4 === 0 && y % 4 === 0);
      data[idx] = accent ? 217 : dark ? 44 : 212;
      data[idx + 1] = accent ? 154 : dark ? 52 : 218;
      data[idx + 2] = accent ? 66 : dark ? 64 : 226;
      data[idx + 3] = 255;
    }
  }
  const tex = new THREE.DataTexture(data, cells, cells, THREE.RGBAFormat);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.magFilter = THREE.NearestFilter;
  tex.minFilter = THREE.NearestFilter;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function disposeMaterialSet(materials: THREE.Material[]) {
  const textures = new Set<THREE.Texture>();
  for (const material of materials) {
    for (const value of Object.values(material)) {
      if (value instanceof THREE.Texture) textures.add(value);
    }
    material.dispose();
  }
  textures.forEach(t => t.dispose());
}

function disposeObject(object: THREE.Object3D, originalMap?: Map<THREE.Mesh, THREE.Material | THREE.Material[]>) {
  const materials = new Set<THREE.Material>();
  object.traverse(child => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry?.dispose();
    const current = Array.isArray(child.material) ? child.material : [child.material];
    for (const m of current) if (m) materials.add(m);
  });
  if (originalMap) {
    for (const orig of originalMap.values()) {
      const list = Array.isArray(orig) ? orig : [orig];
      for (const m of list) if (m) materials.add(m);
    }
  }
  disposeMaterialSet([...materials]);
}

const bgPresets = [
  { id: "dark", label: "深灰", hex: 0x10141b },
  { id: "neutral", label: "中灰", hex: 0x262c35 },
  { id: "light", label: "浅灰", hex: 0xd7dce3 },
] as const;

export function ModelViewer({ media, sourceUrl, sourceName, thumbnailMode = false, onReady, onError, onSaveCover }: ModelViewerProps) {
  const host = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ onReady, onError });
  callbacks.current = { onReady, onError };
  const [wireframe, setWireframe] = useState(false);
  const [grid, setGrid] = useState(!thumbnailMode);
  const [autoRotate, setAutoRotate] = useState(false);
  const [channel, setChannel] = useState<RenderChannel>("pbr");
  const [exposure, setExposure] = useState(1.15);
  const [bgIndex, setBgIndex] = useState(0);
  const [showSkeleton, setShowSkeleton] = useState(false);
  const [stats, setStats] = useState<ModelSceneStats | null>(null);
  const [clips, setClips] = useState<Array<{ name: string; duration: number }>>([]);
  const [clipIndex, setClipIndex] = useState(0);
  const [playing, setPlaying] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [clipProgress, setClipProgress] = useState(0);
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");
  const [saving, setSaving] = useState(false);

  const modelRef = useRef<THREE.Object3D | null>(null);
  const originalMaterialsRef = useRef<Map<THREE.Mesh, THREE.Material | THREE.Material[]>>(new Map());
  const overrideMaterialsRef = useRef<THREE.Material[]>([]);
  const skeletonRef = useRef<THREE.SkeletonHelper | null>(null);
  const gridRef = useRef<THREE.GridHelper | null>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const mixerRef = useRef<THREE.AnimationMixer | null>(null);
  const rawClipsRef = useRef<THREE.AnimationClip[]>([]);
  const activeActionRef = useRef<THREE.AnimationAction | null>(null);
  const playingRef = useRef(true);
  const speedRef = useRef(1);
  const wakeRef = useRef<() => void>(() => undefined);
  const presetCameraRef = useRef<(preset: CameraPreset) => void>(() => undefined);
  const resetRef = useRef<() => void>(() => undefined);
  const captureRef = useRef<Capture | null>(null);

  playingRef.current = playing;
  speedRef.current = speed;

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    setError(""); setWarning(""); setStats(null); setClips([]); setClipIndex(0); setClipProgress(0);
    let alive = true;
    let frame = 0;
    let renderer: THREE.WebGLRenderer;
    try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
    catch { const message = "无法创建 3D 视口，请检查显卡或 WebView2 的硬件加速"; setError(message); callbacks.current.onError?.(message); return; }
    rendererRef.current = renderer;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(bgPresets[bgIndex]?.hex ?? 0x10141b);
    sceneRef.current = scene;
    let environment: ReturnType<THREE.PMREMGenerator["fromScene"]> | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      try { environment = pmrem.fromScene(room, .04); scene.environment = environment.texture; }
      finally { room.dispose(); pmrem.dispose(); }
    } catch { /* Keep direct lights as a safe fallback on weaker GPUs. */ }
    const camera = new THREE.PerspectiveCamera(45, 1, .01, 100000);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, thumbnailMode ? 1 : 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = exposure;
    container.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !thumbnailMode;
    controls.autoRotateSpeed = 2.2;
    controlsRef.current = controls;
    const gridHelper = new THREE.GridHelper(20, 20, 0x56616f, 0x28313c);
    gridHelper.name = "__grid";
    gridHelper.visible = !thumbnailMode && grid;
    gridRef.current = gridHelper;
    scene.add(gridHelper, new THREE.HemisphereLight(0xffffff, 0x465368, 1.25));
    const key = new THREE.DirectionalLight(0xffffff, 1.8); key.position.set(5, 8, 6); scene.add(key);
    const fill = new THREE.DirectionalLight(0xb7c9e9, .55); fill.position.set(-5, 3, -4); scene.add(fill);

    let idleFramesLeft = 12;
    let lastTick = performance.now();
    let lastProgressSync = 0;
    const wake = () => {
      if (!alive || thumbnailMode) return;
      idleFramesLeft = Math.max(idleFramesLeft, 45);
      if (!frame) {
        lastTick = performance.now();
        frame = requestAnimationFrame(draw);
      }
    };
    wakeRef.current = wake;
    controls.addEventListener("change", () => { idleFramesLeft = Math.max(idleFramesLeft, 12); });
    controls.addEventListener("start", wake);

    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      camera.aspect = Math.max(1, width) / Math.max(1, height);
      camera.updateProjectionMatrix();
      if (thumbnailMode) renderer.render(scene, camera); else wake();
    };
    const observer = new ResizeObserver(resize); observer.observe(container); resize();

    const draw = (now = performance.now()) => {
      if (!alive) return;
      frame = 0;
      const dt = Math.min((now - lastTick) / 1000, 0.1);
      lastTick = now;
      const hasActiveAnim = Boolean(mixerRef.current && activeActionRef.current && playingRef.current);
      if (hasActiveAnim && mixerRef.current) {
        mixerRef.current.update(dt * speedRef.current);
        const action = activeActionRef.current;
        const dur = action?.getClip().duration ?? 0;
        if (dur > 0 && now - lastProgressSync > 90) {
          lastProgressSync = now;
          setClipProgress(((action!.time % dur) + dur) % dur / dur);
        }
      }
      const moved = controls.update();
      renderer.render(scene, camera);
      if (hasActiveAnim || controls.autoRotate || moved || idleFramesLeft > 0) {
        if (idleFramesLeft > 0) idleFramesLeft -= 1;
        frame = requestAnimationFrame(draw);
      }
    };
    if (thumbnailMode) renderer.render(scene, camera); else wake();

    const applyCameraView = (object: THREE.Object3D, preset: CameraPreset = "iso") => {
      const sphere = new THREE.Box3().setFromObject(object).getBoundingSphere(new THREE.Sphere());
      const radius = Number.isFinite(sphere.radius) ? Math.max(sphere.radius, .5) : 1;
      controls.target.copy(sphere.center);
      camera.near = Math.max(.001, radius / 1000);
      camera.far = Math.max(100, radius * 1000);
      const offset = preset === "front"
        ? new THREE.Vector3(0, radius * 0.25, radius * 2.5)
        : preset === "side"
          ? new THREE.Vector3(radius * 2.5, radius * 0.25, 0)
          : preset === "top"
            ? new THREE.Vector3(0, radius * 2.6, radius * 0.001)
            : new THREE.Vector3(radius * 1.8, radius * 1.3, radius * 1.8);
      camera.position.copy(sphere.center).add(offset);
      camera.updateProjectionMatrix();
      controls.update();
      if (thumbnailMode) renderer.render(scene, camera); else wake();
    };
    presetCameraRef.current = (preset: CameraPreset) => { if (modelRef.current) applyCameraView(modelRef.current, preset); };
    resetRef.current = () => modelRef.current && applyCameraView(modelRef.current, "iso");

    const capture: Capture = async () => {
      if (!alive || !modelRef.current) throw new Error("模型尚未加载完成");
      renderer.render(scene, camera);
      const blob = await new Promise<Blob>((resolve, reject) => renderer.domElement.toBlob(value => value ? resolve(value) : reject(new Error("无法捕获模型画面")), "image/webp", .88));
      return new Uint8Array(await blob.arrayBuffer());
    };
    captureRef.current = capture;

    const url = sourceUrl || (media ? assetMediaUrl(media.id, "original") : "");
    const ext = (sourceName || media?.originalName || "").split(".").pop()?.toLowerCase();
    const failedResources = new Set<string>();
    const manager = new THREE.LoadingManager();
    manager.onError = resource => {
      const label = resource.startsWith("blob:") ? `内嵌纹理 ${failedResources.size + 1}` : (resource.split("/").pop() || "未知纹理");
      failedResources.add(label);
      if (alive) setWarning(`部分材质或纹理未能加载：${[...failedResources].join("、")}`);
    };
    let ready = false;
    let resourcesReady = false;
    const maybeReady = () => {
      if (ready || !resourcesReady || !modelRef.current || !alive) return;
      ready = true;
      if (failedResources.size && thumbnailMode) {
        callbacks.current.onError?.(`材质或纹理缺失：${[...failedResources].join("、")}`);
        return;
      }
      requestAnimationFrame(() => { if (alive) callbacks.current.onReady?.(capture); });
    };
    manager.onLoad = () => { resourcesReady = true; maybeReady(); };

    const loaded = (object: THREE.Object3D, authoredMaterial: boolean, animations: THREE.AnimationClip[] = []) => {
      if (!alive) { disposeObject(object); return; }
      originalMaterialsRef.current.clear();
      object.traverse(child => {
        if (child instanceof THREE.Mesh) {
          originalMaterialsRef.current.set(child, Array.isArray(child.material) ? [...child.material] : child.material);
        }
      });
      modelRef.current = object;
      scene.add(object);
      applyCameraView(object, "iso");

      if (!thumbnailMode) {
        const computed = computeModelSceneStats(object);
        setStats(computed);
        if (computed.bones > 0) {
          const skel = new THREE.SkeletonHelper(object);
          skel.visible = false;
          scene.add(skel);
          skeletonRef.current = skel;
        }
        const validClips = animations.filter(clip => clip && clip.duration > 0);
        rawClipsRef.current = validClips;
        if (validClips.length > 0) {
          const mixer = new THREE.AnimationMixer(object);
          mixerRef.current = mixer;
          const first = mixer.clipAction(validClips[0]);
          first.play();
          activeActionRef.current = first;
          setClips(validClips.map((c, idx) => ({ name: c.name?.trim() || `动画片段 ${idx + 1}`, duration: c.duration })));
          setClipIndex(0);
          setPlaying(true);
          wake();
        }
      }

      if (!authoredMaterial && !failedResources.size) setWarning("源文件未提供材质，当前使用中性材质预览");
      maybeReady();
    };
    const failed = (reason: unknown) => {
      if (!alive) return;
      const message = `无法加载 3D 预览：${reason instanceof Error ? reason.message : String(reason)}`;
      setError(message); callbacks.current.onError?.(message);
    };
    const load = async () => {
      try {
        if (ext === "glb" || ext === "gltf") {
          const loader = new GLTFLoader(manager);
          if (MeshoptDecoder && (MeshoptDecoder as { supported?: boolean }).supported !== false) {
            loader.setMeshoptDecoder(MeshoptDecoder);
          }
          const value = await loader.loadAsync(url);
          loaded(value.scene, Boolean((value.parser.json.materials as unknown[] | undefined)?.length), value.animations ?? []);
        } else if (ext === "fbx") {
          const object = await new FBXLoader(manager).loadAsync(url);
          let authored = false;
          object.traverse(child => { if (child instanceof THREE.Mesh && child.material) authored = true; });
          loaded(object, authored, object.animations ?? []);
        } else if (ext === "obj") {
          const response = await fetch(url);
          if (!response.ok) throw new Error(`模型读取失败 (${response.status})`);
          const mtlPaths = objMaterialPaths(await response.text());
          let materials: MTLLoader.MaterialCreator | null = null;
          for (const path of mtlPaths) {
            const mtlUrl = resolveModelResource(url, path);
            if (!mtlUrl) { failedResources.add(path); continue; }
            try {
              const loader = new MTLLoader(manager);
              loader.setResourcePath(mtlUrl.slice(0, mtlUrl.lastIndexOf("/") + 1));
              const next = await loader.loadAsync(mtlUrl);
              next.preload();
              resourcesReady = false;
              if (materials) Object.assign(materials.materials, next.materials);
              else materials = next;
            } catch { failedResources.add(path); }
          }
          if (failedResources.size) setWarning(`部分材质或纹理未能加载：${[...failedResources].join("、")}`);
          const loader = new OBJLoader(manager);
          if (materials) loader.setMaterials(materials);
          resourcesReady = false;
          loaded(await loader.loadAsync(url), Boolean(materials));
        } else if (ext === "stl") {
          const geometry = await new STLLoader(manager).loadAsync(url);
          loaded(new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ color: 0xc5ccd6, roughness: .7 })), false);
        } else failed("不支持的 3D 格式");
      } catch (reason) { failed(reason); }
    };
    void load();
    return () => {
      alive = false; cancelAnimationFrame(frame); observer.disconnect(); controls.dispose();
      captureRef.current = null; resetRef.current = () => undefined; wakeRef.current = () => undefined;
      mixerRef.current?.stopAllAction(); mixerRef.current = null; activeActionRef.current = null; rawClipsRef.current = [];
      if (skeletonRef.current) { scene.remove(skeletonRef.current); skeletonRef.current.dispose(); skeletonRef.current = null; }
      if (overrideMaterialsRef.current.length) { disposeMaterialSet(overrideMaterialsRef.current); overrideMaterialsRef.current = []; }
      if (modelRef.current) { scene.remove(modelRef.current); disposeObject(modelRef.current, originalMaterialsRef.current); modelRef.current = null; }
      originalMaterialsRef.current.clear();
      environment?.dispose();
      sceneRef.current = null; rendererRef.current = null; controlsRef.current = null;
      renderer.dispose(); renderer.forceContextLoss(); renderer.domElement.remove();
    };
  }, [media?.id, media?.originalName, sourceUrl, sourceName, thumbnailMode]);

  useEffect(() => {
    const root = modelRef.current;
    if (!root || thumbnailMode) return;
    if (overrideMaterialsRef.current.length) {
      disposeMaterialSet(overrideMaterialsRef.current);
      overrideMaterialsRef.current = [];
    }
    let replacement: THREE.Material | null = null;
    if (channel === "clay") {
      replacement = new THREE.MeshStandardMaterial({ color: 0xd0d5dd, roughness: 0.62, metalness: 0.05, wireframe });
    } else if (channel === "normal") {
      replacement = new THREE.MeshNormalMaterial({ wireframe });
    } else if (channel === "uv") {
      replacement = new THREE.MeshBasicMaterial({ map: createUvCheckerTexture(), wireframe });
    }
    if (replacement) overrideMaterialsRef.current.push(replacement);

    root.traverse(obj => {
      if (!(obj instanceof THREE.Mesh)) return;
      const orig = originalMaterialsRef.current.get(obj);
      if (!orig) return;
      if (channel === "pbr") {
        obj.material = orig;
      } else if (channel === "unlit") {
        const list = Array.isArray(orig) ? orig : [orig];
        const unlitList = list.map(mat => {
          const anyMat = mat as THREE.MeshStandardMaterial;
          const basic = new THREE.MeshBasicMaterial({
            color: anyMat.color ? anyMat.color.clone() : new THREE.Color(0xffffff),
            map: anyMat.map ?? null,
            transparent: mat.transparent,
            opacity: mat.opacity,
            side: mat.side,
            wireframe,
          });
          overrideMaterialsRef.current.push(basic);
          return basic;
        });
        obj.material = Array.isArray(orig) ? unlitList : unlitList[0];
      } else if (replacement) {
        obj.material = replacement;
      }
      const activeList = Array.isArray(obj.material) ? obj.material : [obj.material];
      activeList.forEach(mat => {
        if (mat && "wireframe" in mat) (mat as THREE.MeshStandardMaterial).wireframe = wireframe;
      });
    });
    wakeRef.current();
  }, [channel, wireframe, thumbnailMode, stats]);

  useEffect(() => { if (gridRef.current) { gridRef.current.visible = grid; wakeRef.current(); } }, [grid]);
  useEffect(() => { if (controlsRef.current) { controlsRef.current.autoRotate = autoRotate; wakeRef.current(); } }, [autoRotate]);
  useEffect(() => { if (rendererRef.current) { rendererRef.current.toneMappingExposure = exposure; wakeRef.current(); } }, [exposure]);
  useEffect(() => { if (sceneRef.current) { sceneRef.current.background = new THREE.Color(bgPresets[bgIndex]?.hex ?? 0x10141b); wakeRef.current(); } }, [bgIndex]);
  useEffect(() => { if (skeletonRef.current) { skeletonRef.current.visible = showSkeleton; wakeRef.current(); } }, [showSkeleton, stats]);
  useEffect(() => { if (playing) wakeRef.current(); }, [playing, speed]);

  const selectClip = (nextIndex: number) => {
    const mixer = mixerRef.current;
    const clip = rawClipsRef.current[nextIndex];
    if (!mixer || !clip) return;
    mixer.stopAllAction();
    const action = mixer.clipAction(clip);
    action.reset().play();
    activeActionRef.current = action;
    setClipIndex(nextIndex);
    setClipProgress(0);
    setPlaying(true);
    wakeRef.current();
  };

  const scrubClip = (ratio: number) => {
    const mixer = mixerRef.current;
    const action = activeActionRef.current;
    if (!mixer || !action) return;
    const dur = action.getClip().duration;
    if (dur <= 0) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    action.paused = false;
    action.time = clamped * dur;
    mixer.update(0);
    setClipProgress(clamped);
    wakeRef.current();
  };

  const saveCover = async (automatic: boolean) => {
    if (!onSaveCover || !captureRef.current || saving) return;
    setSaving(true);
    try { if (automatic) resetRef.current(); await onSaveCover(await captureRef.current()); }
    catch (reason) { setError(`保存模型封面失败：${String(reason)}`); }
    finally { setSaving(false); }
  };

  return <div className={`model-viewer-shell ${thumbnailMode ? "thumbnail-render" : ""}`}>
    <div ref={host} className="model-viewer-canvas">
      {!thumbnailMode && stats && <div className="model-viewer-stats" aria-label="模型统计信息">
        <span>三角面 {stats.triangles.toLocaleString("zh-CN")}</span>
        <span>顶点 {stats.vertices.toLocaleString("zh-CN")}</span>
        <span>材质 {stats.materials}</span>
        {stats.bones > 0 && <span>骨骼 {stats.bones}</span>}
        <span>尺寸 {stats.dimensions[0]}×{stats.dimensions[1]}×{stats.dimensions[2]}</span>
      </div>}
    </div>
    {!thumbnailMode && error && <div className="model-viewer-error">{error}</div>}
    {!thumbnailMode && !error && warning && <div className="model-viewer-warning">{warning}</div>}
    {!thumbnailMode && clips.length > 0 && <div className="model-viewer-anim-bar">
      <button type="button" className={playing ? "active" : ""} onClick={() => setPlaying(v => !v)}>{playing ? "暂停" : "播放"}</button>
      <select aria-label="动画片段" value={clipIndex} onChange={e => selectClip(Number(e.target.value))}>
        {clips.map((c, idx) => <option key={`${c.name}-${idx}`} value={idx}>{c.name} ({c.duration.toFixed(1)}s)</option>)}
      </select>
      <input aria-label="动画进度" type="range" min={0} max={1} step={0.005} value={clipProgress} onChange={e => scrubClip(Number(e.target.value))} />
      <select aria-label="动画倍速" value={speed} onChange={e => setSpeed(Number(e.target.value))}>
        <option value={0.5}>0.5x</option>
        <option value={1}>1x</option>
        <option value={2}>2x</option>
      </select>
    </div>}
    {!thumbnailMode && <div className="model-viewer-tools">
      <button onClick={() => resetRef.current()}>适应窗口</button>
      <button onClick={() => presetCameraRef.current("front")}>前视</button>
      <button onClick={() => presetCameraRef.current("side")}>侧视</button>
      <button onClick={() => presetCameraRef.current("top")}>顶视</button>
      <select aria-label="渲染通道" value={channel} onChange={e => setChannel(e.target.value as RenderChannel)}>
        <option value="pbr">PBR 材质</option>
        <option value="clay">白模 Clay</option>
        <option value="normal">法线 Normal</option>
        <option value="unlit">无光 Unlit</option>
        <option value="uv">UV 棋盘格</option>
      </select>
      <button className={grid ? "active" : ""} onClick={() => setGrid(value => !value)}>网格</button>
      <button className={wireframe ? "active" : ""} onClick={() => setWireframe(value => !value)}>线框</button>
      {stats && stats.bones > 0 && <button className={showSkeleton ? "active" : ""} onClick={() => setShowSkeleton(v => !v)}>骨骼</button>}
      <button className={autoRotate ? "active" : ""} onClick={() => setAutoRotate(v => !v)}>转盘</button>
      <button onClick={() => setBgIndex(i => (i + 1) % bgPresets.length)}>背景:{bgPresets[bgIndex].label}</button>
      <label className="model-exposure-label" title="曝光度">
        <span>曝光</span>
        <input aria-label="曝光度" type="range" min={0.4} max={2.5} step={0.05} value={exposure} onChange={e => setExposure(Number(e.target.value))} />
      </label>
      {onSaveCover && <><button disabled={saving} onClick={() => void saveCover(false)}>设为封面</button><button disabled={saving} onClick={() => void saveCover(true)}>重新生成自动封面</button></>}
    </div>}
  </div>;
}
