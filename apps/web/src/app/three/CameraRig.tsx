// Predefined views with smooth, predictable transitions, plus free orbiting. Manual interaction switches to the
// free view; the camera never moves by itself unless the user turned on "follow". Reduced motion: instant.
import { MOTION } from "@itm/ui-kit";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { UNIT_POS } from "@itm/viz";
import { packetFollow, packetVisible } from "./follow";
import { useApp, type CameraPreset } from "../store";

/**
 * Each view frames a part of the world: the point to look at, the width of the scene that must fit, and the
 * pitch of the camera (degrees above the horizon). The distance follows from the size of the canvas, so every
 * view fits at any window size instead of being cropped.
 */
export const PRESETS: Record<Exclude<CameraPreset, "free">, { target: [number, number, number]; width: number; pitch: number; label: string }> = {
  general: { target: [0, 0, -1.0], width: 23.5, pitch: 56, label: "General" },
  cpu: { target: [0, 0, -5.0], width: 22.5, pitch: 74, label: "CPU" },
  registers: { target: [-1.8, 0, -4.4], width: 6, pitch: 64, label: "Registers" },
  ram: { target: [-7.8, 0, 4.6], width: 10.5, pitch: 52, label: "Memory" },
  heap: { target: [0, 0, 4.6], width: 10.5, pitch: 52, label: "Heap" },
  stack: { target: [7.8, 1.2, 4.2], width: 10.5, pitch: 52, label: "Stack" },
};

/** Camera position that fits `width` world units across a canvas of the given aspect ratio. */
export function framing(p: (typeof PRESETS)[keyof typeof PRESETS], aspect: number, fovDeg = 45): [number, number, number] {
  const tanHalf = Math.tan((fovDeg * Math.PI) / 360);
  const d = Math.max(4, (p.width / 2) / (tanHalf * Math.min(aspect, 1.9)) * 1.06);
  const a = (p.pitch * Math.PI) / 180;
  return [p.target[0], p.target[1] + d * Math.sin(a), p.target[2] + d * Math.cos(a)];
}

const ease = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export function CameraRig({ reducedMotion }: { reducedMotion: boolean }) {
  const { camera, gl, invalidate, size } = useThree();
  const aspect = size.width / Math.max(1, size.height);
  const controls = useRef<OrbitControls | null>(null);
  const tween = useRef<{ from: THREE.Vector3; to: THREE.Vector3; tFrom: THREE.Vector3; tTo: THREE.Vector3; start: number; long?: boolean } | null>(null);
  const preset = useApp((s) => s.camera);
  const firstShow = useRef(false);
  /** The stage whose shot is being filmed, and whether its data has already been seen travelling. */
  const shot = useRef({ key: "", seen: false });

  useEffect(() => {
    const c = new OrbitControls(camera, gl.domElement);
    c.enableDamping = false;
    c.minDistance = 2.5;
    c.maxDistance = 45;
    c.maxPolarAngle = Math.PI * 0.47; // never below the floor
    c.target.set(...PRESETS.general.target);
    camera.position.set(...framing(PRESETS.general, aspect));
    c.update();
    if (!reducedMotion) {
      // Fly-in on first show: from higher and farther away down to the framing of the current view.
      camera.position.set(camera.position.x + 8, camera.position.y * 1.9, camera.position.z + 10);
      c.update();
      firstShow.current = true;
    }
    const onChange = () => invalidate();
    // Grabbing the camera takes it away from the narration: the automatic mode stops (pressing Auto again gives it back).
    const onStart = () => { tween.current = null; if (useApp.getState().autoplay) useApp.setState({ autoplay: false }); if (useApp.getState().camera !== "free") useApp.setState({ camera: "free" }); };
    c.addEventListener("change", onChange);
    c.addEventListener("start", onStart);
    controls.current = c;
    return () => { c.removeEventListener("change", onChange); c.removeEventListener("start", onStart); c.dispose(); controls.current = null; };
  }, [camera, gl, invalidate]);

  useEffect(() => {
    const c = controls.current;
    if (!c || preset === "free") return;
    const p = PRESETS[preset];
    const to = new THREE.Vector3(...framing(p, aspect)), tTo = new THREE.Vector3(...p.target);
    if (reducedMotion) {
      camera.position.copy(to); c.target.copy(tTo); c.update(); invalidate();
      return;
    }
    tween.current = { from: camera.position.clone(), to, tFrom: c.target.clone(), tTo, start: performance.now(), long: firstShow.current };
    firstShow.current = false;
    invalidate();
  }, [preset, camera, invalidate, reducedMotion, aspect]);

  // Narrated walk: the camera leans towards the working unit and follows the data while it travels along a wire.
  // When the walk ends it returns to the framing of the view.
  const focusUnit = useApp((s) => s.focusUnit);
  const autoplay = useApp((s) => s.autoplay);
  // Automatic mode starting again takes the camera back from a free view.
  useEffect(() => { if (autoplay && useApp.getState().camera === "free") useApp.setState({ camera: "cpu" }); if (autoplay) shot.current = { key: "", seen: false }; }, [autoplay]);
  useEffect(() => {
    const c = controls.current, key = useApp.getState().camera;
    if (!c || key === "free" || focusUnit) return;
    const p = PRESETS[key];
    const to = new THREE.Vector3(...framing(p, aspect)), tTo = new THREE.Vector3(...p.target);
    if (reducedMotion) { camera.position.copy(to); c.target.copy(tTo); c.update(); invalidate(); return; }
    tween.current = { from: camera.position.clone(), to, tFrom: c.target.clone(), tTo, start: performance.now() };
    invalidate();
  }, [focusUnit]);
  const wantPos = useRef(new THREE.Vector3()), wantTarget = useRef(new THREE.Vector3());

  useFrame((_, dt) => {
    const tw = tween.current, c = controls.current;
    const st = useApp.getState();
    const unit = st.focusUnit ? UNIT_POS[st.focusUnit as keyof typeof UNIT_POS] : undefined;
    if (c && unit && (st.walk || st.parts !== null) && !reducedMotion && (st.camera === "cpu" || st.camera === "general")) {
      // Follow: damped chase of a pose computed from the packet (while one travels) or the working unit.
      tween.current = null;
      // A shot per stage: frame both ends of the wire (or the unit alone), come close, then drift with the data.
      // A load or store also looks at the memory page, so the datapath and the memory are framed together.
      const tile = st.focusTile;
      const p = PRESETS[tile ? "general" : st.camera];
      const base = new THREE.Vector3(...framing(p, aspect)), tBase = new THREE.Vector3(...p.target);
      const from = st.focusFrom ? UNIT_POS[st.focusFrom as keyof typeof UNIT_POS] : undefined, to = st.focusTo ? UNIT_POS[st.focusTo as keyof typeof UNIT_POS] : undefined;
      const a = from ?? unit, z = to ?? unit;
      const sep = Math.hypot(a.x - z.x, a.z - z.z);
      // One continuous shot per stage: first the camera goes to frame the wire (the card appears when it arrives),
      // then it drifts with the data, and when the data arrives it STAYS there: no swing back to the middle.
      const key = st.walk ? `${st.walk.step}:${st.walk.index}` : `parts:${st.parts}`;
      if (shot.current.key !== key) shot.current = { key, seen: false };
      const chasing = !tile && packetVisible();
      if (chasing) shot.current.seen = true;
      if (tile || !shot.current.seen || chasing) {
        // On a narrow canvas (a phone held upright) the whole board is small, so the shot comes closer: it frames
        // just the two ends of the wire, or the part being introduced.
        const narrow = size.width < 640;
        let cx = (a.x + z.x) / 2, cz = (a.z + z.z) / 2;
        let zoom = narrow ? THREE.MathUtils.clamp((sep + 5) / p.width, 0.36, 0.85) : THREE.MathUtils.clamp(0.42 + sep / 36, 0.5, 0.8);
        // The components tour looks at one part at a time from a comfortable distance.
        if (!st.walk) zoom = narrow ? 0.45 : 0.85;
        if (tile) { cx = (unit.x + tile.x) / 2; cz = (unit.z + tile.z) / 2; zoom = 0.85; }
        else if (chasing) { cx = cx * 0.35 + packetFollow.x * 0.65; cz = cz * 0.35 + packetFollow.z * 0.65; }
        wantTarget.current.set(tBase.x + (cx - tBase.x) * 0.85, tBase.y, tBase.z + (cz - tBase.z) * 0.85);
        wantPos.current.copy(wantTarget.current).add(base.sub(tBase).multiplyScalar(zoom));
      }
      const f = 1 - Math.exp(-2.8 * Math.min(dt, 0.1));
      camera.position.lerp(wantPos.current, f);
      c.target.lerp(wantTarget.current, f);
      c.update();
      if (camera.position.distanceTo(wantPos.current) > 0.01 || c.target.distanceTo(wantTarget.current) > 0.01) invalidate();
      return;
    }
    if (!tw || !c) return;
    const t = Math.max(0, Math.min(1, (performance.now() - tw.start) / (tw.long ? 1700 : MOTION.camera)));
    const k = ease(t);
    camera.position.lerpVectors(tw.from, tw.to, k);
    c.target.lerpVectors(tw.tFrom, tw.tTo, k);
    c.update();
    if (t < 1) invalidate(); else tween.current = null;
  });
  return null;
}
