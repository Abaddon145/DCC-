import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { X } from "lucide-react";
import { mediaLibraryFileUrl } from "../lib/api";
import { pbrChannelLabels, type PbrChannel, type PbrMaterialSet } from "../lib/pbrMaterialSet";
import type { MediaEntry } from "../types";

interface Props {
  materialSet: PbrMaterialSet<MediaEntry>;
  onClose: () => void;
}

type ShapeKind = "sphere" | "cube" | "plane";

export function PbrMaterialViewer({ materialSet, onClose }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const [shape, setShape] = useState<ShapeKind>("sphere");
  const [tiling, setTiling] = useState(2);
  const [dispScale, setDispScale] = useState(0.06);
  const [roughnessVal, setRoughnessVal] = useState(1);
  const [metalnessVal, setMetalnessVal] = useState(materialSet.channels.metallic ? 1 : 0);
  const [autoRotate, setAutoRotate] = useState(true);

  const meshRef = useRef<THREE.Mesh | null>(null);
  const matRef = useRef<THREE.MeshStandardMaterial | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const texturesRef = useRef<THREE.Texture[]>([]);

  useEffect(() => {
    const container = host.current;
    if (!container) return;
    let alive = true;
    let frame = 0;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x10141b);
    let environment: ReturnType<THREE.PMREMGenerator["fromScene"]> | null = null;
    try {
      const pmrem = new THREE.PMREMGenerator(renderer);
      const room = new RoomEnvironment();
      try {
        environment = pmrem.fromScene(room, 0.04);
        scene.environment = environment.texture;
      } finally {
        room.dispose();
        pmrem.dispose();
      }
    } catch { /* fallback lights */ }

    const camera = new THREE.PerspectiveCamera(40, 1, 0.05, 100);
    camera.position.set(0, 0.35, 3.2);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.autoRotate = autoRotate;
    controls.autoRotateSpeed = 1.8;
    controlsRef.current = controls;

    scene.add(new THREE.HemisphereLight(0xffffff, 0x3b475a, 0.9));
    const key = new THREE.DirectionalLight(0xffffff, 1.9);
    key.position.set(4, 6, 5);
    scene.add(key);

    const material = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: roughnessVal,
      metalness: metalnessVal,
      displacementScale: dispScale,
    });
    matRef.current = material;

    const loader = new THREE.TextureLoader();
    const loadedTextures: THREE.Texture[] = [];
    const loadChannel = (channel: PbrChannel, srgb: boolean, assign: (tex: THREE.Texture) => void) => {
      const entry = materialSet.channels[channel];
      if (!entry) return;
      const url = mediaLibraryFileUrl(entry.primaryFileId);
      loader.load(url, tex => {
        if (!alive) { tex.dispose(); return; }
        tex.wrapS = THREE.RepeatWrapping;
        tex.wrapT = THREE.RepeatWrapping;
        tex.repeat.set(tiling, tiling);
        if (srgb) tex.colorSpace = THREE.SRGBColorSpace;
        tex.needsUpdate = true;
        loadedTextures.push(tex);
        texturesRef.current = loadedTextures;
        assign(tex);
        material.needsUpdate = true;
      });
    };

    loadChannel("albedo", true, tex => { material.map = tex; });
    loadChannel("normal", false, tex => { material.normalMap = tex; });
    loadChannel("roughness", false, tex => { material.roughnessMap = tex; });
    loadChannel("metallic", false, tex => { material.metalnessMap = tex; });
    loadChannel("ao", false, tex => { material.aoMap = tex; });
    loadChannel("height", false, tex => { material.displacementMap = tex; });
    loadChannel("emissive", true, tex => { material.emissiveMap = tex; material.emissive = new THREE.Color(0xffffff); });

    const mesh = new THREE.Mesh(new THREE.SphereGeometry(1, 96, 96), material);
    meshRef.current = mesh;
    scene.add(mesh);

    const resize = () => {
      const { width, height } = container.getBoundingClientRect();
      renderer.setSize(Math.max(1, width), Math.max(1, height), false);
      camera.aspect = Math.max(1, width) / Math.max(1, height);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    const draw = () => {
      if (!alive) return;
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(draw);
    };
    draw();

    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      mesh.geometry.dispose();
      material.dispose();
      loadedTextures.forEach(t => t.dispose());
      texturesRef.current = [];
      environment?.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [materialSet]);

  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    mesh.geometry.dispose();
    if (shape === "cube") mesh.geometry = new THREE.BoxGeometry(1.5, 1.5, 1.5, 32, 32, 32);
    else if (shape === "plane") mesh.geometry = new THREE.PlaneGeometry(2.1, 2.1, 96, 96);
    else mesh.geometry = new THREE.SphereGeometry(1, 96, 96);
  }, [shape]);

  useEffect(() => {
    texturesRef.current.forEach(tex => {
      tex.repeat.set(tiling, tiling);
      tex.needsUpdate = true;
    });
  }, [tiling]);

  useEffect(() => {
    if (!matRef.current) return;
    matRef.current.roughness = roughnessVal;
    matRef.current.metalness = metalnessVal;
    matRef.current.displacementScale = dispScale;
    matRef.current.needsUpdate = true;
  }, [roughnessVal, metalnessVal, dispScale]);

  useEffect(() => {
    if (controlsRef.current) controlsRef.current.autoRotate = autoRotate;
  }, [autoRotate]);

  return <div className="modal-backdrop" onClick={onClose}>
    <div className="modal-card" style={{ width: "min(900px, 92vw)", height: "min(680px, 88vh)", display: "flex", flexDirection: "column", overflow: "hidden" }} onClick={e => e.stopPropagation()}>
      <header className="modal-header">
        <div>
          <span className="eyebrow">PBR MATERIAL PREVIEW</span>
          <h2>{materialSet.name} · 实时材质球预览</h2>
        </div>
        <button className="icon-button" aria-label="关闭材质球预览" onClick={onClose}><X size={18} /></button>
      </header>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 6, padding: "8px 16px", borderBottom: "1px solid var(--border)", fontSize: 12 }}>
        {(Object.keys(materialSet.channels) as PbrChannel[]).map(ch => (
          <span key={ch} style={{ padding: "2px 8px", borderRadius: 99, background: "rgba(217,154,66,0.16)", color: "#f0c784" }}>
            {pbrChannelLabels[ch]}
          </span>
        ))}
      </div>
      <div ref={host} style={{ flex: 1, minHeight: 280, position: "relative" }} />
      <footer className="model-viewer-tools" style={{ gap: 10 }}>
        <button className={shape === "sphere" ? "active" : ""} onClick={() => setShape("sphere")}>球体</button>
        <button className={shape === "cube" ? "active" : ""} onClick={() => setShape("cube")}>立方体</button>
        <button className={shape === "plane" ? "active" : ""} onClick={() => setShape("plane")}>平面</button>
        <button className={autoRotate ? "active" : ""} onClick={() => setAutoRotate(v => !v)}>转盘</button>
        <label className="model-exposure-label"><span>平铺 {tiling}x</span><input type="range" min={1} max={8} step={1} value={tiling} onChange={e => setTiling(Number(e.target.value))} /></label>
        <label className="model-exposure-label"><span>粗糙 {roughnessVal.toFixed(2)}</span><input type="range" min={0} max={1} step={0.05} value={roughnessVal} onChange={e => setRoughnessVal(Number(e.target.value))} /></label>
        <label className="model-exposure-label"><span>金属 {metalnessVal.toFixed(2)}</span><input type="range" min={0} max={1} step={0.05} value={metalnessVal} onChange={e => setMetalnessVal(Number(e.target.value))} /></label>
        {materialSet.channels.height && <label className="model-exposure-label"><span>置换 {dispScale.toFixed(2)}</span><input type="range" min={0} max={0.2} step={0.01} value={dispScale} onChange={e => setDispScale(Number(e.target.value))} /></label>}
      </footer>
    </div>
  </div>;
}
