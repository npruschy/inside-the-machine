// Text in the 3D scene: drawn into a 2D canvas and used as a sprite texture. No font downloads, no workers from
// blob: URLs (so it works under the strict CSP and offline). Textures are cached and disposed when evicted.
import { FONT, SURFACE, TEXT } from "@itm/ui-kit";
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef, type ReactNode } from "react";
import * as THREE from "three";

interface Entry { texture: THREE.CanvasTexture; aspect: number }
const cache = new Map<string, Entry>();
const MAX = 400;

function texture(text: string, color: string, background: boolean, mono: boolean): Entry {
  const key = `${color}|${background}|${mono}|${text}`;
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); return hit; }
  const px = 80, pad = background ? 28 : 6;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d")!;
  const font = `600 ${px}px ${mono ? FONT.mono : FONT.ui}`;
  ctx.font = font;
  const lines = text.split("\n");
  const w = Math.ceil(Math.max(...lines.map((l) => ctx.measureText(l).width))) + pad * 2;
  const h = Math.ceil(px * 1.25 * lines.length) + pad * 2;
  canvas.width = w; canvas.height = h;
  if (background) {
    ctx.fillStyle = SURFACE.bg + "e6";
    ctx.strokeStyle = color;
    ctx.lineWidth = 4;
    ctx.beginPath(); ctx.roundRect(1.5, 1.5, w - 3, h - 3, 22); ctx.fill(); ctx.stroke();
  }
  ctx.font = font;
  ctx.fillStyle = color;
  ctx.textBaseline = "top";
  lines.forEach((l, i) => ctx.fillText(l, pad, pad + i * px * 1.25));
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  const entry = { texture: tex, aspect: w / h };
  cache.set(key, entry);
  if (cache.size > MAX) {
    const [oldKey, old] = cache.entries().next().value as [string, Entry];
    cache.delete(oldKey);
    old.texture.dispose();
  }
  return entry;
}

export function Label({ text, position, height = 0.32, color = TEXT.fg, background = false, mono = false }: {
  text: string; position: [number, number, number]; height?: number; color?: string; background?: boolean; mono?: boolean;
}) {
  const { texture: map, aspect } = useMemo(() => texture(text, color, background, mono), [text, color, background, mono]);
  const lines = text.split("\n").length;
  return (
    <sprite position={position} scale={[height * aspect * lines, height * lines, 1]} renderOrder={10}>
      <spriteMaterial map={map} depthTest={false} depthWrite={false} transparent toneMapped={false} />
    </sprite>
  );
}

/** Frees every cached label texture (when the 3D world unmounts). */
export function disposeLabels(): void {
  for (const e of cache.values()) e.texture.dispose();
  cache.clear();
}

/**
 * Text printed on a surface (lying flat, like a marking on a circuit board): readable from above without hovering
 * over the object. It shrinks to fit `maxWidth` instead of overflowing its component.
 */
export function FlatLabel({ text, position, height = 0.36, maxWidth, color = TEXT.fg, mono = false }: {
  text: string; position: [number, number, number]; height?: number; maxWidth: number; color?: string; mono?: boolean;
}) {
  const { texture: map, aspect } = useMemo(() => texture(text, color, false, mono), [text, color, mono]);
  const h = Math.min(height, maxWidth / aspect);
  return (
    <mesh position={position} rotation={[-Math.PI / 2, 0, 0]} renderOrder={5} raycast={() => null}>
      <planeGeometry args={[h * aspect, h]} />
      <meshBasicMaterial map={map} transparent depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/**
 * Keeps its children at a readable on-screen size: they grow when the camera is far away and shrink when it is
 * close (a label next to the camera would otherwise fill the screen). `reference` is the camera distance at which
 * the children have their natural size.
 */
export function ConstSize({ children, reference = 22, min = 0.4, max = 1.5 }: { children: ReactNode; reference?: number; min?: number; max?: number }) {
  const g = useRef<THREE.Group>(null);
  const v = useMemo(() => new THREE.Vector3(), []);
  useFrame(({ camera }) => {
    const o = g.current;
    if (!o) return;
    o.getWorldPosition(v);
    o.scale.setScalar(THREE.MathUtils.clamp(camera.position.distanceTo(v) / reference, min, max));
  });
  return <group ref={g}>{children}</group>;
}
