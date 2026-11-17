import { unpackSysroot, type Sysroot, type WorkerReply } from "@itm/toolchain";

const LIMITS = { "llvm.wasm": 128 * 1024 * 1024, "sysroot.bin": 32 * 1024 * 1024 } as const;
type AssetName = keyof typeof LIMITS;
interface Asset { name: AssetName; bytes: number; sha256: string }
interface Manifest { assets: [Asset, Asset] }
interface Loaded { llvm: WebAssembly.Module; sysroot: Sysroot }
type Progress = (event: Extract<WorkerReply, { type: "progress" }>) => void;

async function readBytes(res: Response, maximum: number, progress?: (loaded: number) => void, exact = false): Promise<Uint8Array<ArrayBuffer>> {
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const reader = res.body?.getReader();
  if (!reader) throw new Error("Empty response.");
  const data = new Uint8Array(maximum);
  let loaded = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (loaded + value.length > maximum) throw new Error("Response exceeds its size limit.");
      data.set(value, loaded);
      loaded += value.length;
      progress?.(loaded);
    }
  } catch (e) {
    await reader.cancel().catch(() => undefined);
    throw e;
  } finally {
    reader.releaseLock();
  }
  if (exact && loaded !== maximum) throw new Error(`Expected ${maximum} bytes, received ${loaded}.`);
  return data.subarray(0, loaded);
}

async function manifestFrom(response: Response): Promise<Manifest> {
  const obj: unknown = JSON.parse(new TextDecoder().decode(await readBytes(response, 16 * 1024)));
  const data = obj as { assets?: unknown } | null;
  if (!Array.isArray(data?.assets) || data.assets.length !== 2) throw new Error("Invalid compiler manifest.");
  const assets = (Object.keys(LIMITS) as AssetName[]).map((name) => {
    const entry = data.assets as Partial<Asset>[];
    const match = entry.find((e) => e?.name === name);
    if (!match || !Number.isSafeInteger(match.bytes) || match.bytes! < 8 || match.bytes! > LIMITS[name] ||
        typeof match.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(match.sha256)) {
      throw new Error(`Invalid compiler manifest entry for ${name}.`);
    }
    return { name, bytes: match.bytes!, sha256: match.sha256 };
  });
  return { assets: [assets[0]!, assets[1]!] };
}

function keyFor(base: URL, asset: Asset): string { return `${new URL(asset.name, base).href}?sha256=${asset.sha256}`; }

async function readAsset(res: Response, asset: Asset, fromCache: boolean, progress: Progress) {
  const bytes = await readBytes(res, asset.bytes, (loaded) =>
    progress({ type: "progress", asset: asset.name, loaded, total: asset.bytes, fromCache }), true);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  if (hex !== asset.sha256) throw new Error(`${asset.name}: integrity check failed.`);
  return bytes;
}

async function loadVersion(base: URL, manifest: Manifest, cache: Cache | undefined, cacheOnly: boolean, progress: Progress) {
  const files = await Promise.all(manifest.assets.map(async (asset) => {
    const key = keyFor(base, asset);
    const hit = await cache?.match(key).catch(() => undefined);
    if (hit) {
      try { return { key, bytes: await readAsset(hit, asset, true, progress), hit: true }; }
      catch (e) { if (cacheOnly) throw e; }
    }
    if (cacheOnly) throw new Error(`${asset.name} is missing from the offline cache.`);
    const res = await fetch(new URL(asset.name, base), { cache: "no-store", redirect: "error" });
    return { key, bytes: await readAsset(res, asset, false, progress), hit: false };
  }));
  const llvm = await WebAssembly.compile(files[0]!.bytes);
  const sysroot = unpackSysroot(files[1]!.bytes);
  return { llvm, sysroot, files };
}

export async function loadCompilerAssets(base: URL, progress: Progress): Promise<Loaded> {
  if (base.origin !== self.location.origin || !base.pathname.endsWith("/") || base.search || base.hash) {
    throw new Error("The compiler asset directory must be on the same origin as the app.");
  }
  const cacheName = `itm-assets-v2:${base.pathname}`;
  const run = async (exclusive: boolean) => {
    const cache = await globalThis.caches?.open(cacheName).catch(() => undefined);
    const url = new URL("manifest.json", base);
    try {
      const manifest = await manifestFrom(await fetch(url, { cache: "no-store", redirect: "error" }));
      const loaded = await loadVersion(base, manifest, cache, false, progress);
      if (cache) {
        try {
          for (const f of loaded.files) if (!f.hit) await cache.put(f.key, new Response(f.bytes));
          await cache.put(url, new Response(JSON.stringify(manifest)));
          // Only a writer holding the deployment lock may prune. A failed update leaves the old pointer intact.
          if (exclusive) {
            const keep = new Set([url.href, ...loaded.files.map((f) => f.key)]);
            for (const request of await cache.keys()) if (!keep.has(request.url)) await cache.delete(request);
          }
        } catch { /* Quota and disabled storage must not prevent online use. */ }
      }
      return loaded;
    } catch (e) {
      const saved = await cache?.match(url).catch(() => undefined);
      if (!saved) throw e;
      return loadVersion(base, await manifestFrom(saved), cache, true, progress);
    }
  };
  return navigator.locks ? navigator.locks.request(cacheName, () => run(true)) : run(false);
}
