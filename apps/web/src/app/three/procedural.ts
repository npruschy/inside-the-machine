// Textures drawn at run time on 2D canvases (no image files, nothing to download): the scene background, the circuit
// board, the floor and the hatch of the zones that nobody may access. Created once and disposed with the world.
import * as THREE from "three";

const cache = new Map<string, THREE.CanvasTexture>();

function canvasTexture(key: string, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, repeat = false): THREE.CanvasTexture {
  const hit = cache.get(key);
  if (hit) return hit;
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d")!, w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  cache.set(key, t);
  return t;
}

/** Deterministic pseudo-random numbers, so the board looks the same every time. */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
}

/** A soft vertical gradient with a vignette: the "room" the machine sits in. */
export function backgroundTexture(): THREE.CanvasTexture {
  return canvasTexture("bg", 16, 512, (g, w, h) => {
    const v = g.createLinearGradient(0, 0, 0, h);
    v.addColorStop(0, "#101a2b"); v.addColorStop(0.5, "#080d15"); v.addColorStop(1, "#04060a");
    g.fillStyle = v; g.fillRect(0, 0, w, h);
  });
}

/** The printed circuit board: dark substrate, faint orthogonal traces, solder dots and corner screws. */
export function boardTexture(widthUnits: number, depthUnits: number): THREE.CanvasTexture {
  const W = 2048, H = Math.round((W * depthUnits) / widthUnits);
  return canvasTexture(`board-${widthUnits}x${depthUnits}`, W, H, (g, w, h) => {
    const base = g.createLinearGradient(0, 0, w, h);
    base.addColorStop(0, "#112036"); base.addColorStop(1, "#0b1626");
    g.fillStyle = base; g.fillRect(0, 0, w, h);
    const r = rng(7);
    // Faint traces: short orthogonal runs, like routing on a real board.
    g.lineCap = "round";
    for (let i = 0; i < 160; i++) {
      const x = r() * w, y = r() * h, len = 80 + r() * 320, horizontal = r() < 0.5;
      g.strokeStyle = `rgba(110, 160, 230, ${0.035 + r() * 0.05})`; g.lineWidth = 3 + r() * 3;
      g.beginPath(); g.moveTo(x, y);
      if (horizontal) { g.lineTo(x + len, y); g.lineTo(x + len + 40, y + (r() < 0.5 ? -40 : 40)); } else { g.lineTo(x, y + len); g.lineTo(x + (r() < 0.5 ? -40 : 40), y + len + 40); }
      g.stroke();
    }
    // Solder dots on a regular grid.
    g.fillStyle = "rgba(150, 190, 255, 0.07)";
    for (let x = 30; x < w; x += 52) for (let y = 30; y < h; y += 52) { g.beginPath(); g.arc(x, y, 2.2, 0, 6.3); g.fill(); }
    // Inner border and corner screws.
    g.strokeStyle = "rgba(56, 189, 248, 0.32)"; g.lineWidth = 4;
    g.beginPath(); g.roundRect(46, 46, w - 92, h - 92, 26); g.stroke();
    for (const [x, y] of [[86, 86], [w - 86, 86], [86, h - 86], [w - 86, h - 86]] as const) {
      g.fillStyle = "#0a111c"; g.beginPath(); g.arc(x, y, 24, 0, 6.3); g.fill();
      g.strokeStyle = "rgba(180, 200, 230, 0.55)"; g.lineWidth = 4; g.beginPath(); g.arc(x, y, 24, 0, 6.3); g.stroke();
      g.beginPath(); g.moveTo(x - 12, y); g.lineTo(x + 12, y); g.moveTo(x, y - 12); g.lineTo(x, y + 12); g.stroke();
    }
  });
}

/** A radial glow on the floor under the machine, fading to nothing. */
export function floorTexture(): THREE.CanvasTexture {
  return canvasTexture("floor", 512, 512, (g, w, h) => {
    const rg = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, w / 2);
    rg.addColorStop(0, "rgba(56, 130, 220, 0.30)"); rg.addColorStop(0.45, "rgba(40, 90, 170, 0.12)"); rg.addColorStop(1, "rgba(20, 40, 80, 0)");
    g.fillStyle = rg; g.fillRect(0, 0, w, h);
  });
}

/** A fine dot grid (tiled) for the floor. */
export function dotsTexture(): THREE.CanvasTexture {
  return canvasTexture("dots", 128, 128, (g) => {
    g.fillStyle = "rgba(150, 180, 230, 0.28)";
    g.beginPath(); g.arc(64, 64, 2.4, 0, 6.3); g.fill();
  }, true);
}

/** Diagonal hatch for the zones that no access may touch. */
export function flowTexture(): THREE.CanvasTexture {
  return canvasTexture("flow", 128, 4, (g, w, h) => {
    const grad = g.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(0.55, "rgba(120,200,255,0.05)"); grad.addColorStop(0.9, "rgba(190,235,255,0.9)"); grad.addColorStop(1, "rgba(0,0,0,0)");
    g.fillStyle = "#000"; g.fillRect(0, 0, w, h); g.fillStyle = grad; g.fillRect(0, 0, w, h);
  }, true);
}

export function hatchTexture(): THREE.CanvasTexture {
  return canvasTexture("hatch", 256, 256, (g, w, h) => {
    g.fillStyle = "#2a1318"; g.fillRect(0, 0, w, h);
    g.strokeStyle = "rgba(248, 113, 113, 0.55)"; g.lineWidth = 14;
    for (let i = -h; i < w + h; i += 40) { g.beginPath(); g.moveTo(i, h); g.lineTo(i + h, 0); g.stroke(); }
  }, true);
}

export function disposeProcedural(): void {
  for (const t of cache.values()) t.dispose();
  cache.clear();
}
