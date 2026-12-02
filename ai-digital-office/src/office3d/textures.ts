import * as THREE from 'three';

/** Procedural canvas textures (no external image assets required). */

function canvas(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return { c, g: c.getContext('2d')! };
}

function rand(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function tex(c: HTMLCanvasElement, repeat: [number, number], srgb = true) {
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Oak plank floor + matching roughness map. */
export function woodFloor(repeat: [number, number]) {
  const W = 1024, H = 1024;
  const { c, g } = canvas(W, H);
  const r = canvas(W, H);
  const R = rand(7);
  const plankH = H / 8;
  for (let row = 0; row < 8; row++) {
    let x = -R() * 400;
    while (x < W) {
      const len = 300 + R() * 380;
      const base = 168 + R() * 28;
      const col = `rgb(${base + 22},${base - 8},${base - 52})`;
      g.fillStyle = col;
      g.fillRect(x, row * plankH, len, plankH);
      // grain
      for (let k = 0; k < 40; k++) {
        const y = row * plankH + R() * plankH;
        g.strokeStyle = `rgba(${90 + R() * 40},${60 + R() * 30},${30},${0.06 + R() * 0.08})`;
        g.lineWidth = 1 + R() * 2;
        g.beginPath();
        g.moveTo(x, y);
        for (let s = 0; s <= len; s += 40) g.lineTo(x + s, y + Math.sin((s + k * 30) * 0.02) * 2.5);
        g.stroke();
      }
      // seams
      g.fillStyle = 'rgba(60,40,25,0.55)';
      g.fillRect(x, row * plankH, 2, plankH);
      r.g.fillStyle = `rgb(${110 + R() * 40},${110 + R() * 40},${110 + R() * 40})`;
      r.g.fillRect(x, row * plankH, len, plankH);
      x += len;
    }
    g.fillStyle = 'rgba(60,40,25,0.5)';
    g.fillRect(0, row * plankH, W, 2);
    r.g.fillStyle = '#e0e0e0';
    r.g.fillRect(0, row * plankH, W, 2);
  }
  const map = tex(c, repeat);
  const rough = tex(r.c, repeat, false);
  return { map, rough };
}

export function carpet(color: string, repeat: [number, number]) {
  const { c, g } = canvas(512, 512);
  g.fillStyle = color;
  g.fillRect(0, 0, 512, 512);
  const R = rand(3);
  for (let i = 0; i < 26000; i++) {
    const v = R() * 40 - 20;
    g.fillStyle = `rgba(${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${v > 0 ? 255 : 0},${Math.abs(v) / 400})`;
    g.fillRect(R() * 512, R() * 512, 2, 2);
  }
  // subtle tile pattern
  g.strokeStyle = 'rgba(0,0,0,0.06)';
  g.lineWidth = 2;
  for (let i = 0; i <= 512; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
  return tex(c, repeat);
}

export function tiles(repeat: [number, number]) {
  const { c, g } = canvas(512, 512);
  const R = rand(11);
  for (let y = 0; y < 4; y++) for (let x = 0; x < 4; x++) {
    const v = 150 + R() * 20;
    g.fillStyle = `rgb(${v},${v + 2},${v + 6})`;
    g.fillRect(x * 128, y * 128, 128, 128);
  }
  g.strokeStyle = '#7d8590';
  g.lineWidth = 3;
  for (let i = 0; i <= 512; i += 128) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 512); g.stroke(); g.beginPath(); g.moveTo(0, i); g.lineTo(512, i); g.stroke(); }
  return tex(c, repeat);
}

export function fabricNoise(color: string) {
  const { c, g } = canvas(256, 256);
  g.fillStyle = color; g.fillRect(0, 0, 256, 256);
  const R = rand(5);
  for (let y = 0; y < 256; y += 2) { g.fillStyle = `rgba(0,0,0,${0.02 + R() * 0.03})`; g.fillRect(0, y, 256, 1); }
  for (let x = 0; x < 256; x += 2) { g.fillStyle = `rgba(255,255,255,${0.015 + R() * 0.02})`; g.fillRect(x, 0, 1, 256); }
  return tex(c, [2, 2]);
}

export function walnut() {
  const { c, g } = canvas(512, 256);
  g.fillStyle = '#5a3a25'; g.fillRect(0, 0, 512, 256);
  const R = rand(9);
  for (let k = 0; k < 120; k++) {
    const y = R() * 256;
    g.strokeStyle = `rgba(${30 + R() * 30},${18 + R() * 14},${10},${0.15 + R() * 0.2})`;
    g.lineWidth = 0.5 + R() * 2;
    g.beginPath(); g.moveTo(0, y);
    for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.01 + k) * 4);
    g.stroke();
  }
  return tex(c, [1, 1]);
}

/** City skyline seen through the window wall. */
export function skyline() {
  const W = 4096, H = 1024;
  const { c, g } = canvas(W, H);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#8fb8e0');
  sky.addColorStop(0.55, '#cfe0ee');
  sky.addColorStop(1, '#eef2f2');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const R = rand(21);
  // far layer
  for (let x = 0; x < W;) {
    const w = 60 + R() * 140, h = 180 + R() * 300;
    g.fillStyle = `rgba(${150 + R() * 20},${165 + R() * 20},${185 + R() * 15},0.9)`;
    g.fillRect(x, H - h - 120, w, h + 120);
    x += w + R() * 10;
  }
  // near layer with windows
  for (let x = -50; x < W;) {
    const w = 120 + R() * 220, h = 260 + R() * 420;
    const top = H - h;
    const v = 95 + R() * 40;
    g.fillStyle = `rgb(${v},${v + 10},${v + 22})`;
    g.fillRect(x, top, w, h);
    g.fillStyle = 'rgba(255,255,255,0.08)';
    g.fillRect(x, top, w * 0.12, h);
    for (let yy = top + 14; yy < H - 10; yy += 22) for (let xx = x + 10; xx < x + w - 12; xx += 18) {
      g.fillStyle = R() > 0.7 ? 'rgba(230,240,250,0.55)' : 'rgba(60,80,105,0.45)';
      g.fillRect(xx, yy, 10, 12);
    }
    x += w + 20 + R() * 40;
  }
  // tree line
  for (let x = 0; x < W; x += 18) {
    g.fillStyle = `rgba(${55 + R() * 20},${85 + R() * 25},${55},0.95)`;
    g.beginPath(); g.arc(x, H - 30 - R() * 20, 22 + R() * 18, 0, Math.PI * 2); g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export function logoTexture() {
  const { c, g } = canvas(2048, 512);
  g.clearRect(0, 0, 2048, 512);
  g.fillStyle = '#0f172a';
  g.font = '700 150px "Pretendard", "Noto Sans KR", Arial, sans-serif';
  g.textAlign = 'center';
  g.fillText('AI DIGITAL OFFICE', 1024, 210);
  g.fillStyle = '#0369a1';
  g.font = '600 64px "Noto Sans KR", Arial, sans-serif';
  g.fillText('THE FUTURE OF WORK', 1024, 300);
  g.fillStyle = '#334155';
  g.font = '500 70px "Noto Sans KR", Arial, sans-serif';
  g.fillText('AI디지털미래교육연구소', 1024, 410);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function keyboardTexture() {
  const { c, g } = canvas(256, 96);
  g.fillStyle = '#2b2f36'; g.fillRect(0, 0, 256, 96);
  g.fillStyle = '#d7dbe0';
  for (let r = 0; r < 5; r++) for (let k = 0; k < 15; k++) g.fillRect(4 + k * 16.6, 5 + r * 18, 14, 15);
  return tex(c, [1, 1]);
}

export function labelTexture(lines: { text: string; font: string; color: string }[], w = 512, h = 128, bg = '#f8fafc') {
  const { c, g } = canvas(w, h);
  g.fillStyle = bg; g.fillRect(0, 0, w, h);
  let y = 0;
  const step = h / (lines.length + 0.4);
  g.textAlign = 'center';
  for (const l of lines) {
    y += step;
    g.fillStyle = l.color; g.font = l.font;
    g.fillText(l.text, w / 2, y);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function rackTexture() {
  const { c, g } = canvas(128, 512);
  g.fillStyle = '#16191e'; g.fillRect(0, 0, 128, 512);
  const R = rand(4);
  for (let y = 8; y < 504; y += 24) {
    g.fillStyle = '#2a2f37'; g.fillRect(6, y, 116, 20);
    for (let k = 0; k < 4; k++) { g.fillStyle = R() > 0.4 ? '#22c55e' : (R() > 0.5 ? '#38bdf8' : '#f59e0b'); g.fillRect(12 + k * 8, y + 8, 4, 4); }
    g.fillStyle = '#0b0d10'; g.fillRect(60, y + 4, 56, 12);
  }
  return tex(c, [1, 1]);
}
