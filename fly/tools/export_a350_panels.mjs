// The A350's plates and buttons (src/a350panels.js) as a file for the Rust app (its cockpits/A350-panels.bin,
// src/plates.rs): node tools/export_a350_panels.mjs <out file>. Needs Chrome (CHROME=<path>); THREE_DIR=<folder> takes
// three.module.js from there instead of the CDN.
//
// The file: "A35P", version, then the byte lengths of its three parts (u32 each): gzip (JSON length u32, the JSON, the
// vertices), the picture of all plates (WebP), what of it is lit (WebP). A vertex, 28 bytes, in the deck's own frame:
// position 3 × f32 (m, x right, y ahead, z up from between the pilots' eyes), normal 3 × i8, flags u8 (1: it shows the
// picture of its control's cap), place in the picture 2 × u16 (1/8 pixel), colour sRGB 3 × u8, 0, control i16 (-1:
// none), 0 0; three make a triangle. The JSON says the rest (`go`: what a key does, `sys`: one of the A350's own (src/a350sys.js): its kind, its position at rest, its tip, `angs`: a selector's own angles, `lever`: which lever this is): the plates of a deck with 2 and with 4 engines, their
// controls, their moving parts, and for each state of a pushbutton's lights how far its picture is moved.
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = process.argv[2] || 'A350-panels.bin';
const cdn = fs.readFileSync(path.join(ROOT, '..', 'index.html'), 'utf8').match(/https:\/\/cdn\.jsdelivr\.net\/npm\/three@[^"]*three\.module(?:\.min)?\.js/);
const three = process.env.THREE_DIR ? '/three/three.module.js' : cdn && cdn[0];

async function make() {
  const THREE = await import('three');
  await import('/src/a350sys.js'); // (what the A350's own buttons are and show: before the plates are made)
  const { buildA350 } = await import('/src/cockpit3d.js');
  // one of the A350's own (src/a350sys.js; the Rust app's src/a350sys.rs does the same): its kind, where it rests
  const own = (c) => { const d = c.u && c.u.sys && FG.a350sys.D[c.id]; if (!d) return null; let tip = ''; try { tip = typeof d.tip === 'function' ? d.tip() : d.tip; } catch { /* (needs a flight) */ }
    return { k: d.k, rest: d.rest || 0, n: d.opts ? d.opts.length : 0, spring: !!d.spring, tip }; };
  const AW = 4096, plates = [], decks = {}, all = [], verts = [];
  const cut = []; // (pictures to pack: { w, h, draw(base, glow, x, y), at(x, y) })
  for (const n of [2, 4]) {
    const pit = buildA350(n, null);
    pit.root.updateMatrixWorld(true);
    decks[n] = [];
    for (const q of pit.plates) {
      const cs = q.panel.all, W = q.panel.base.width, H = q.panel.base.height, k = q.panel.k;
      const key = `${q.plate.id}|${q.shape.rest.length}|${JSON.stringify(cs.map((c) => [c.id, c.x, c.y]))}`;
      const had = all.findIndex((a) => a.key === key && a.m.every((v, i) => Math.abs(v - q.mesh.matrixWorld.elements[i]) < 1e-6));
      if (had >= 0) { decks[n].push(had); continue; }
      decks[n].push(all.length);
      all.push({ key, m: [...q.mesh.matrixWorld.elements], q, cs, W, H, k });
    }
  }
  const copy = (c) => { const d = document.createElement('canvas'); d.width = c.width; d.height = c.height; d.getContext('2d').drawImage(c, 0, 0); return d; };
  for (const a of all) {
    const { q, cs, W, H, k } = a, P = q.panel;
    const force = (st) => { for (const c of cs) {
      c.raw ||= c.legends; c.legends = () => c.raw().map((l, i) => l && { ...l, on: !!((st >> i) & 1) });
      c.isOn = () => !!(st & 2); c.lit = () => !!(st & 1);
    } P.paint(true); return [copy(P.base), copy(P.glow)]; };
    a.states = [0, 1, 2, 3].map(force);
    cut.push({ w: W, h: H, src: a.states[0], sx: 0, sy: 0, put: (x, y) => { a.x = x; a.y = y; } });
    cs.forEach((c) => {
      const L = ['pb', 'lamp'].includes(c.k) ? c.raw() : null;
      const which = c.k === 'fire' ? [1] : c.k === 'rp' || (c.k === 'key' && (c.u || c.call || c.green || c.tcas)) ? [2] : L ? [1, 2, 3].filter((s) => (!(s & 1) || (L[0] && L[0].t)) && (!(s & 2) || (L[1] && L[1].t))) : [];
      c.moves = {};
      const sx = Math.max(0, Math.floor((c.x - c.w / 2) * k) - 2), sy = Math.max(0, Math.floor((c.y - c.h / 2) * k) - 2), w = Math.ceil(c.w * k) + 5, h = Math.ceil(c.h * k) + 5;
      for (const s of which) cut.push({ w, h, src: a.states[s], sx, sy, put: (x, y) => { c.moves[s] = [x - (a.x + sx), y - (a.y + sy)]; } });
    });
  }
  // the digits of the number windows, a row for each colour
  const GL = '0123456789.:-*<>ABCDEFGHIJKLMNOPQRSTUVWXYZ+/otd•', COL = ['#e9edf1', '#30d158', '#8d96a0', '#3ccfff', '#f2b35a', '#0a0d10', '#8bc53f'], GF = 40, gc = [0, 1].map(() => document.createElement('canvas'));
  const font = `600 ${GF}px ui-monospace, monospace`; let adv = 0;
  { const x = gc[0].getContext('2d'); x.font = font; adv = Math.ceil(x.measureText('0').width); }
  for (const c of gc) { c.width = (adv + 2) * (GL.length + 1); c.height = (GF + 8) * COL.length; const x = c.getContext('2d'); x.fillStyle = c === gc[0] ? '#05070a' : '#000'; x.fillRect(0, 0, c.width, c.height); x.font = font; x.textBaseline = 'middle'; x.textAlign = 'center';
    COL.forEach((col, r) => { const y = r * (GF + 8); if (r === 5) { x.fillStyle = COL[6]; x.fillRect(0, y, c.width, GF + 8); } x.fillStyle = COL[r]; x.fillRect(GL.length * (adv + 2), y, adv + 2, GF + 8); /* (dark on the green box; last a block of the colour) */ x.fillStyle = col; [...GL].forEach((ch, i) => x.fillText(ch, i * (adv + 2) + adv / 2 + 1, r * (GF + 8) + GF / 2 + 4)); }); }
  const glyphs = { chars: GL, adv, em: GF, cw: adv + 2, ch: GF + 8 };
  cut.push({ w: gc[0].width, h: gc[0].height, src: gc, sx: 0, sy: 0, put: (x, y) => { glyphs.x = x; glyphs.y = y; } });

  // packed: the tallest first, in the lowest place that is wide enough
  let sky = [[0, AW, 0]];
  cut.sort((a, b) => b.h - a.h || b.w - a.w);
  for (const c of cut) {
    const w = c.w + 2, h = c.h + 2; let best = null;
    for (let i = 0; i < sky.length; i++) { const x = sky[i][0]; if (x + w > AW) break; let y = 0; for (let j = i; j < sky.length && sky[j][0] < x + w; j++) y = Math.max(y, sky[j][2]); if (!best || y < best[1]) best = [x, y]; }
    const [x, y] = best; c.x = x; c.y = y; c.put(x, y);
    sky = sky.flatMap(([a, b, t]) => (b <= x || a >= x + w ? [[a, b, t]] : [...(a < x ? [[a, x, t]] : []), ...(b > x + w ? [[x + w, b, t]] : [])])).concat([[x, x + w, y + h]]).sort((a, b) => a[0] - b[0]);
  }
  const AH = Math.ceil(Math.max(...sky.map((s) => s[2])) / 4) * 4;
  const pics = [0, 1].map((i) => { const c = document.createElement('canvas'); c.width = AW; c.height = AH; const x = c.getContext('2d'); x.fillStyle = '#000'; x.fillRect(0, 0, AW, AH); for (const q of cut) x.drawImage(q.src[i], q.sx, q.sy, q.w, q.h, q.x, q.y, q.w, q.h); return c; });

  let n = 0;
  for (const a of all) {
    const { q, cs, W, H } = a, S = q.shape, idx = S.geo.index.array, uv = S.geo.attributes.uv.array, col = S.geo.attributes.color.array;
    const m = q.mesh.matrixWorld, nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3(), c3 = new THREE.Color(), at = [], n0 = n;
    const push = (p, nn, u, w, rgb, flag, who) => {
      const b = new DataView(new ArrayBuffer(28)); v.set(...p).applyMatrix4(m); [v.x, v.y, v.z].forEach((x, i) => b.setFloat32(i * 4, x, true));
      v.set(...nn).applyMatrix3(nm).normalize(); [v.x, v.y, v.z].forEach((x, i) => b.setInt8(12 + i, Math.round(x * 127)));
      b.setUint8(15, flag); b.setUint16(16, Math.round((a.x + u * W) * 8), true); b.setUint16(18, Math.round((a.y + (1 - w) * H) * 8), true);
      rgb.forEach((x, i) => b.setUint8(20 + i, x)); b.setInt16(24, who, true); verts.push(new Uint8Array(b.buffer)); n++;
    };
    for (let i = 0; i < idx.length; i++) {
      const j = idx[i]; at[i] = j;
      c3.setRGB(col[j * 3], col[j * 3 + 1], col[j * 3 + 2]).convertLinearToSRGB();
      push([0, 1, 2].map((k) => S.rest[j * 3 + k]), [0, 1, 2].map((k) => S.restN[j * 3 + k]), uv[j * 2], uv[j * 2 + 1], [c3.r, c3.g, c3.b].map((x) => Math.round(Math.max(0, Math.min(1, x)) * 255)), S.own[j] >= 0 && (1 - uv[j * 2 + 1]) * H < H - 7 ? 1 : 0, S.own[j]);
    }
    // (a part's triangles stand together: its corners do)
    const parts = S.parts.map((p) => { const i0 = at.findIndex((j) => j >= p.a && j < p.b); let i1 = i0; while (i1 < at.length && at[i1] >= p.a && at[i1] < p.b) i1++; return { c: cs.indexOf(p.c), kind: p.name, a: i0, b: i1, pivot: p.pivot || [] }; });
    // (the small lamps are only painted on the plate: a face over each, so that it can light up)
    cs.forEach((c, i) => {
      if (c.k !== 'lamp') return;
      const X = (x) => (x - q.plate.w / 2) / 1000, Y = (y) => (q.plate.h / 2 - y) / 1000, z = 0.0037, w = c.w / 2 - 0.2, h = c.h / 2 - 0.2, k = a.k;
      const t = [[-1, 1], [1, 1], [1, -1], [-1, 1], [1, -1], [-1, -1]].map(([s, d]) => [c.x + s * w, c.y + d * h]);
      t.forEach(([x, y]) => push([X(x), Y(y), z], [0, 0, 1], (x * k) / W, 1 - (y * k) / H, [255, 255, 255], 1, i));
    });
    plates.push({ id: q.plate.id, w: q.plate.w, h: q.plate.h, m: a.m, verts: [n0, n - n0], parts, controls: cs.map((c) => ({
      id: c.id, k: c.k, can: !!c.can, what: c.what || null, sys: own(c), go: own(c) ? null : c.go || null, angs: c.angs || null, lever: c.lever || null, x: c.x, y: c.y, w: c.w || 0, h: c.h || 0, label: c.can ? String(c.label2 || c.label || c.tip()).replace('\n', ' ') : '', guard: c.g != null, opts: c.opts || null, spring: !!c.spring, park: !!c.park,
      use: own(c) ? null : c.use || null, up: c.up || 0, rmp: c.rmp ?? null, lcd: c.lcd || null, abrk: !!c.abrk, tex: c.moves || {},
    })) });
  }
  const blob = (c) => new Promise((r) => c.toBlob(r, 'image/webp', 1));
  const json = new TextEncoder().encode(JSON.stringify({ atlas: [AW, AH], press: 0.0028, glyphs, decks, plates }));
  const parts = [new Uint8Array(new Uint32Array([json.length]).buffer), json, ...verts];
  await fetch('/save/data', { method: 'POST', body: new Blob(parts) });
  await fetch('/save/base', { method: 'POST', body: await blob(pics[0]) });
  await fetch('/save/glow', { method: 'POST', body: await blob(pics[1]) });
  await fetch('/save/done', { method: 'POST', body: `${plates.length} plates, ${plates.reduce((s, p) => s + p.controls.filter((c) => c.can).length, 0)} controls, ${n / 3} triangles, picture ${AW} by ${AH}` });
}

const page = `<!doctype html><script type="importmap">{"imports":{"three":"${three}"}}</script>
<script>window.FG={panelScale:0.8,pilot:{type:'A350-900',active:false,state:{gearDown:true,gear:1,lever:0,conf:0,n1:[20,20],onGround:true,autobrake:0,spec:{engines:2,conf:[{name:'0'}]}}}}</script>
<script type="module">(${make})().catch((e)=>fetch('/save/failed',{method:'POST',body:String(e.stack||e)}))</script>`;
const got = {};
let chrome;
const srv = http.createServer((q, r) => {
  const p = decodeURIComponent(new URL(q.url, 'http://x').pathname);
  if (q.method === 'POST') {
    const b = []; q.on('data', (d) => b.push(d)); q.on('end', () => { r.writeHead(200).end(); const k = path.basename(p); got[k] = Buffer.concat(b); if (k === 'done' || k === 'failed') end(k); });
    return;
  }
  if (p === '/export.html') { r.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }).end(page); return; }
  const f = p.startsWith('/three/') ? path.join(process.env.THREE_DIR || '', path.basename(p)) : path.join(ROOT, p);
  fs.readFile(f, (e, d) => (e ? r.writeHead(404).end() : r.writeHead(200, { 'Content-Type': /\.m?js$/.test(f) ? 'text/javascript' : 'application/octet-stream' }).end(d)));
});
function end(k) {
  chrome.kill(); srv.close();
  if (k === 'failed') { console.error(String(got.failed)); process.exit(1); }
  const z = zlib.gzipSync(got.data, { level: 9 }), h = Buffer.alloc(20);
  h.write('A35P', 0); [1, z.length, got.base.length, got.glow.length].forEach((x, i) => h.writeUInt32LE(x, 4 + i * 4));
  fs.writeFileSync(out, Buffer.concat([h, z, got.base, got.glow]));
  console.log(`${out}: ${String(got.done)}, ${Math.round(fs.statSync(out).size / 1024)} KB`);
  process.exit(0);
}
srv.listen(0, '127.0.0.1', () => {
  const bin = process.env.CHROME || ['/usr/bin/google-chrome', '/usr/bin/chromium', '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'].find((f) => fs.existsSync(f));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a350-panels-'));
  chrome = spawn(bin, ['--headless=new', '--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', ...(process.env.THREE_DIR ? ['--no-proxy-server'] : []), `--user-data-dir=${dir}`, `http://127.0.0.1:${srv.address().port}/export.html`], { stdio: 'ignore' });
  setTimeout(() => { console.error('timed out'); chrome.kill(); process.exit(1); }, 180000);
});
