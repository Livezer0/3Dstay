/**
 * Takes the picture of each district from above that the light districts stand on:
 *   node scripts/surroundings/plan_pictures.mjs            # every district
 *   node scripts/surroundings/plan_pictures.mjs makati     # one
 *
 * Reads public/models/<slug>.glb, .json and .scene.json, writes public/geo/plan/<slug>.webp (1280 x 1280,
 * the district's bounds stretched to a square, north up) and small/<slug>.webp (512 x 512, for districts
 * seen from afar). Needs Playwright with Chromium (`npx playwright
 * install chromium`), which is not a dependency of the site: `npm i --no-save playwright` first.
 * Only worth running again when streets or roofs have changed visibly; the site works with older pictures.
 */
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const { chromium } = createRequire(import.meta.url)("playwright");
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const models = path.join(root, "public/models");
const SIZE = 1280, SMALL = 512;

const page = `<!DOCTYPE html><body style="margin:0"><script type="importmap">{"imports":{"three":"/node_modules/three/build/three.module.js","three/addons/":"/node_modules/three/examples/jsm/"}}</script>
<script type="module">
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/addons/loaders/DRACOLoader.js";
const slug = new URLSearchParams(location.search).get("m");
const [meta, extra] = await Promise.all([slug + ".json", slug + ".scene.json"].map((f) => fetch("/public/models/" + f).then((r) => r.json())));
const loader = new GLTFLoader().setDRACOLoader(new DRACOLoader().setDecoderPath("/public/draco/"));
const scene = new THREE.Scene();
scene.background = new THREE.Color("#8f8c84");
scene.add((await loader.loadAsync("/public/models/" + slug + ".glb")).scene);
scene.traverse((o) => { if (o.isMesh) for (const m of [o.material].flat()) { m.metalness = 0; if (m.map) m.map.anisotropy = 8; } });
const n = extra.trees.length / 5, t = extra.trees;
const crowns = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 1 }), n);
for (let i = 0; i < n; i++) {
  const [x, z, , r, h] = t.slice(i * 5, i * 5 + 5).map((v) => v / 10);
  crowns.setMatrixAt(i, new THREE.Matrix4().makeScale(r, r * 0.6, r).setPosition(x, h - r * 0.5, z));
  crowns.setColorAt(i, new THREE.Color().setHSL(0.25 + (i % 7) * 0.008, 0.4, 0.11 + (i % 5) * 0.018));
}
scene.add(crowns, new THREE.HemisphereLight("#ffffff", "#b9b5aa", 2.1));
const sun = new THREE.DirectionalLight("#fff7ea", 1.1);
sun.position.set(-500, 900, 600);
scene.add(sun);
const { bounds: b, origin: o } = meta, k = 111320 * Math.cos((o.lat * Math.PI) / 180);
const x0 = (b.west - o.lng) * k, x1 = (b.east - o.lng) * k, z0 = -(b.north - o.lat) * 110540, z1 = -(b.south - o.lat) * 110540;
const cam = new THREE.OrthographicCamera(-(x1 - x0) / 2, (x1 - x0) / 2, (z1 - z0) / 2, -(z1 - z0) / 2, 1, 3000);
cam.position.set((x0 + x1) / 2, 1500, (z0 + z1) / 2);
cam.up.set(0, 0, -1);
cam.lookAt((x0 + x1) / 2, 0, (z0 + z1) / 2);
const gl = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
gl.setSize(${SIZE} * 2, ${SIZE} * 2);
gl.render(scene, cam);
const shrink = (from, size) => {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  const ctx = c.getContext("2d");
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(from, 0, 0, size, size);
  return c;
};
const full = shrink(gl.domElement, ${SIZE});
window.pictures = [full, shrink(full, ${SMALL})].map((c) => c.toDataURL("image/webp", 0.78));
</script>`;

const types = { ".js": "text/javascript", ".json": "application/json", ".wasm": "application/wasm", ".glb": "model/gltf-binary" };
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url ?? "/", "http://x").pathname);
  if (url === "/") return res.setHeader("content-type", "text/html").end(page);
  const file = path.join(root, url);
  if (!file.startsWith(root + path.sep) || !/^\/(public|node_modules\/three)\//.test(url) || !fs.existsSync(file)) return res.writeHead(404).end();
  res.setHeader("content-type", types[path.extname(file)] ?? "application/octet-stream");
  fs.createReadStream(file).pipe(res);
});
await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
const names = process.argv.slice(2);
const slugs = names.length ? names : fs.readdirSync(models).filter((f) => f.endsWith(".scene.json")).map((f) => f.replace(".scene.json", ""));
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
const out = path.join(root, "public/geo/plan");
fs.mkdirSync(path.join(out, "small"), { recursive: true });
for (const slug of slugs) {
  const tab = await browser.newPage();
  tab.on("pageerror", (e) => console.error(slug, e.message));
  await tab.goto(`http://127.0.0.1:${server.address().port}/?m=${slug}`);
  await tab.waitForFunction(() => window.pictures, null, { timeout: 120000 });
  const [data, small] = await tab.evaluate(() => window.pictures);
  fs.writeFileSync(path.join(out, `${slug}.webp`), Buffer.from(data.split(",")[1], "base64"));
  fs.writeFileSync(path.join(out, "small", `${slug}.webp`), Buffer.from(small.split(",")[1], "base64"));
  console.log(`${slug}: ${(data.length * 0.75 / 1000).toFixed(0)} kB, small ${(small.length * 0.75 / 1000).toFixed(0)} kB`);
  await tab.close();
}
await browser.close();
server.close();
