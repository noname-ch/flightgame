#!/usr/bin/env node
// Films the moving backgrounds of the main menu in the game itself, in photo mode, one frame after the other, and saves
// them as img/<mode>.mp4 (the web page and the Rust app both play these files):
//
//   node tools/videos.mjs                  all three
//   node tools/videos.mjs missions         only this one
//   node tools/videos.mjs --try missions   a few small frames into img/try/ (to find a good view)
//
// Needs Node 22+, Chrome (CHROME=/path/to/chrome if it isn't found) and ffmpeg. With a graphics card every frame is a full
// picture of the photo mode at 1080p. Without one (SOFT=1) it takes the quick picture the photo mode shows while the camera
// moves, a few a second, and ffmpeg makes the frames between them: some ten minutes a clip.
// A clip runs round: its last second fades into its first. H.264 without B-frames, so the app's small reader can play it.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ROOT, end, open, run, setUp } from './booth.mjs';

const SEA = { lat: 46.8, lon: 8.2 };
// As tools/pictures.mjs SHOTS, and how it moves in the seconds T of the clip: the aircraft's speed over the ground (m/s),
// and `at(T, wave)` what is added to the bank, the nose (°) and the camera's yaw, pitch and head. wave(seconds): -1 … 1.
const CLIPS = [
  { name: 'fly', secs: 12, type: 'A350-900', ...SEA, alt: 8600, hdg: 236, wx: 'sea', light: 'Golden hour', cam: 'cockpit', lens: 22, speed: 240,
    at: '({ bank: 5 * wave(24, 0.1), nose: 0.5 * wave(9) })' },
  { name: 'tycoon', secs: 12, type: 'A350-900', livery: 'classic-red', ...SEA, alt: 8200, hdg: 60, bank: 5, wx: 'sea', wxo: { cover: 1 }, light: 'Sunset', yaw: 158, pitch: 88, lens: 34, len: 0.42,
    pad: { bottom: 0.2, left: 0.24 }, speed: 235, at: '({ bank: 2 * wave(15), nose: 0.3 * wave(8), yaw: -14 * T / 12, pitch: 1.2 * T / 12 })' },
  { name: 'missions', secs: 12, type: 'B777-300ER', livery: 'classic-red', ...SEA, alt: 5200, hdg: 90, bank: -6, gear: 1, conf: 9, wx: 'storm', wxo: { cover: 0.85, rain: 0, haze: 2.4 }, light: 'Sunset', yaw: 203, pitch: 96, lens: 60, len: 0.5,
    pad: { bottom: 0.16, left: 0.24 }, speed: 80, at: '({ bank: 4 * wave(3.1) + 1.6 * wave(1.3, 1), nose: 1.1 * wave(2.3) + 0.5 * wave(0.9), slip: 5 * wave(5.2), yaw: -9 * T / 12 })' },
];

const args = process.argv.slice(2), quick = args.includes('--try'), soft = !!process.env.SOFT;
const only = args.find((a) => !a.startsWith('--'));
const list = only ? CLIPS.filter((c) => only.split(',').includes(c.name)) : CLIPS;
if (!list.length) { console.error(`No such clip. There are: ${CLIPS.map((c) => c.name).join(', ')}`); process.exit(1); }
const FPS = 30, STEP = quick ? 3 : soft ? 1 / Number(process.env.RATE || 5) : 1 / FPS; // (seconds from one filmed frame to the next)
// (without a graphics card larger than the film: made smaller, the edges come out smooth)
const [W, H] = process.env.SIZE ? process.env.SIZE.split('x').map(Number) : quick ? [640, 360] : soft ? [1600, 900] : [1920, 1080], SAMPLES = quick ? 0 : Number(process.env.SAMPLES || (soft ? 0 : 24)), FADE = 1;
const OUT = path.join(ROOT, 'img', quick ? 'try' : '');
fs.mkdirSync(OUT, { recursive: true });

/* global FG */
await open();
// (the photo mode holds the pose it was given: always this one object, so a new pose reaches it)
await run(() => { const P = FG.pilot, real = P.pose, held = {}; P.pose = () => Object.assign(held, real()); });
let bad = 0;
for (const c of list) {
  const from = Date.now(), dir = process.env.FRAMES ? path.join(process.env.FRAMES, c.name) : fs.mkdtempSync(path.join(os.tmpdir(), `fg-video-${c.name}-`));
  fs.mkdirSync(dir, { recursive: true });
  try {
    await setUp(c, W, H);
    if (soft && !SAMPLES) await run(() => FG.photo.set('quality', 'ultra')); // (its quick picture is the finer one)
    await run((c) => {
      const P = FG.pilot, st = P.state, v = FG.view3d, was = { lat: st.lat, lon: st.lon, phi: st.phi, theta: st.theta, psi: st.psi, yaw: v.orbit.yaw, pitch: v.orbit.pitch };
      const old = v.map;
      const at = new Function('T', 'wave', `return ${c.at}`);
      window.__film = (T, samples) => {
        const m = at(T, (secs, on = 0) => Math.sin((T / secs + on) * 2 * Math.PI)), way = (c.hdg * Math.PI) / 180;
        st.lat = was.lat + (T * c.speed * Math.cos(way)) / 111320;
        st.lon = was.lon + (T * c.speed * Math.sin(way)) / (111320 * Math.cos((was.lat * Math.PI) / 180));
        st.phi = was.phi + (m.bank || 0); st.theta = was.theta + (m.nose || 0); st.psi = was.psi + (m.slip || 0);
        v.orbit.yaw = was.yaw + (m.yaw || 0); v.orbit.pitch = was.pitch + (m.pitch || 0);
        P.pose();
        const s = v.photo.st;
        return new Promise((done, fail) => {
          let n = 0;
          const step = () => {
            if (s.error) return fail(new Error(s.error));
            // (the camera follows with the next frame; then the picture stands)
            if (++n > 2 && s.rest >= 1 && s.sample >= samples) return done(old.getCanvas().toDataURL('image/jpeg', 0.96).split(',')[1]);
            // (without a graphics card all its samples at once: the map's tiles still coming in would start it over)
            if (samples) s.tiles = samples * Math.ceil(innerWidth / 512) * Math.ceil(innerHeight / 512);
            old.once('render', step); old.triggerRepaint();
          };
          old.once('render', step); old.triggerRepaint();
        });
      };
    }, c);
    const total = Math.round((c.secs + FADE) / STEP) + 1;
    for (let i = 0; i < total; i++) {
      const file = path.join(dir, `${String(i).padStart(4, '0')}.jpg`);
      if (process.env.FRAMES && fs.existsSync(file)) continue; // (goes on where it was stopped)
      const at = Date.now();
      fs.writeFileSync(file, Buffer.from(await run((T, n) => window.__film(T, n), i * STEP, SAMPLES), 'base64'));
      if (i < 3 || i % 20 === 0) console.log(`  ${c.name} ${i + 1}/${total}: ${((Date.now() - at) / 1000).toFixed(1)} s`);
    }
    if (quick) { fs.cpSync(dir, path.join(OUT, c.name), { recursive: true }); continue; }
    // the frames between, the noise of the quick pictures taken out, the end faded into the beginning
    const smooth = soft ? `scale=1280:720:flags=area,minterpolate=fps=${FPS}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1,` : '';
    const film = path.join(OUT, `${c.name}.mp4`);
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(1 / STEP), '-i', path.join(dir, '%04d.jpg'), '-filter_complex',
      `[0:v]${smooth}hqdn3d=2:2:9:9,format=yuv420p,split[a][b];[a]trim=${FADE}:${c.secs + FADE},setpts=PTS-STARTPTS[m];[b]trim=0:${FADE},setpts=PTS-STARTPTS[s];[m][s]xfade=transition=fade:duration=${FADE}:offset=${c.secs - FADE},format=yuv420p[v]`,
      '-map', '[v]', '-an', '-colorspace', 'smpte170m', '-color_primaries', 'smpte170m', '-color_trc', 'smpte170m', '-color_range', 'tv', '-c:v', 'libx264', '-profile:v', 'main', '-preset', 'veryslow', '-crf', process.env.CRF || '26', '-bf', '0', '-g', '60', '-movflags', '+faststart', film]);
    console.log(`· ${c.name}: ${(fs.statSync(film).size / 1024).toFixed(0)} kB, ${((Date.now() - from) / 60000).toFixed(1)} min`);
  } catch (e) { bad++; console.log(`✗ ${c.name}: ${e.message.split('\n')[0]}`); }
  if (!process.env.FRAMES) fs.rmSync(dir, { recursive: true, force: true });
}
end(bad ? 1 : 0);
