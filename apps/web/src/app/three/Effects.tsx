// The look of the scene around the machine: background, floor, lights and the glow of lit parts (bloom).
// Bloom only brightens what is deliberately over-bright (lit wires, outlines of active chips): the threshold is above
// every ordinary surface and every label, so text never glows.
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useMemo, useRef } from "react";
import * as THREE from "three";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/examples/jsm/postprocessing/UnrealBloomPass.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { backgroundTexture, dotsTexture, floorTexture } from "./procedural";

/** Soft image-based lighting from a procedural room (generated locally: no downloads), so metals read as metal. */
export function Environment({ intensity = 0.6 }: { intensity?: number }) {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = intensity;
    return () => { scene.environment = null; env.dispose(); pmrem.dispose(); };
  }, [gl, scene, intensity]);
  return null;
}

/** Background gradient, distance fog, a glow and a dot grid on the floor. */
export function Backdrop() {
  const { scene } = useThree();
  useEffect(() => {
    scene.background = backgroundTexture();
    scene.fog = new THREE.FogExp2(0x0a111c, 0.014);
    return () => { scene.background = null; scene.fog = null; };
  }, [scene]);
  const dots = useMemo(() => { const t = dotsTexture(); t.repeat.set(70, 70); return t; }, []);
  const glow = useMemo(() => floorTexture(), []);
  return (
    <group position={[0, -0.34, -2]}>
      <mesh rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[140, 140]} />
        <meshStandardMaterial color="#0a111c" roughness={0.95} metalness={0.05} />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.01, 0]}>
        <planeGeometry args={[140, 140]} />
        <meshBasicMaterial map={dots} transparent opacity={0.22} depthWrite={false} fog />
      </mesh>
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.02, 0.5]}>
        <planeGeometry args={[64, 52]} />
        <meshBasicMaterial map={glow} transparent depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

export function Lights({ shadows }: { shadows: boolean }) {
  return (
    <>
      <hemisphereLight args={["#9bbcff", "#0a0e16", 0.55]} />
      <directionalLight position={[7, 18, 9]} intensity={2.1} color="#fff1df" castShadow={shadows} shadow-mapSize={[2048, 2048]} shadow-bias={-0.0004}
        shadow-camera-left={-16} shadow-camera-right={16} shadow-camera-top={14} shadow-camera-bottom={-14} />
      <directionalLight position={[-11, 7, -13]} intensity={1.1} color="#38bdf8" />
      <directionalLight position={[12, 5, -8]} intensity={0.5} color="#a78bfa" />
    </>
  );
}

/** Renders the scene through a bloom pass (high quality only). It takes over R3F's own rendering. */
export function Bloom({ strength = 0.5 }: { strength?: number }) {
  const { gl, scene, camera, size } = useThree();
  const composer = useMemo(() => {
    const target = new THREE.WebGLRenderTarget(size.width, size.height, { type: THREE.HalfFloatType, samples: 4 });
    const c = new EffectComposer(gl, target);
    c.addPass(new RenderPass(scene, camera));
    c.addPass(new UnrealBloomPass(new THREE.Vector2(size.width, size.height), strength, 0.55, 1.0));
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera, strength]);
  useEffect(() => { composer.setPixelRatio(gl.getPixelRatio()); composer.setSize(size.width, size.height); }, [composer, gl, size]);
  useEffect(() => () => composer.dispose(), [composer]);
  useFrame(() => composer.render(), 1);
  return null;
}

/** Slow motes of light drifting above the board: depth and life, never information. */
export function Dust({ count = 140 }: { count?: number }) {
  const ref = useRef<THREE.Points>(null);
  const { geo, base } = useMemo(() => {
    let seed = 7;
    const r = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; };
    const base = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) { base[i * 3] = (r() - 0.5) * 40; base[i * 3 + 1] = 0.6 + r() * 7; base[i * 3 + 2] = (r() - 0.5) * 30 - 2; }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(base.slice(), 3));
    return { geo, base };
  }, [count]);
  useEffect(() => () => geo.dispose(), [geo]);
  useFrame(({ clock }) => {
    const pos = geo.getAttribute("position") as THREE.BufferAttribute;
    const t = clock.elapsedTime;
    for (let i = 0; i < count; i++) {
      pos.setXYZ(i, base[i * 3]! + Math.sin(t * 0.15 + i) * 0.8, base[i * 3 + 1]! + Math.sin(t * 0.3 + i * 1.7) * 0.5, base[i * 3 + 2]! + Math.cos(t * 0.12 + i * 0.6) * 0.8);
    }
    pos.needsUpdate = true;
  });
  return (
    <points ref={ref} geometry={geo} raycast={() => null}>
      <pointsMaterial color="#9ccaff" size={0.07} transparent opacity={0.5} depthWrite={false} blending={THREE.AdditiveBlending} sizeAttenuation toneMapped={false} />
    </points>
  );
}
