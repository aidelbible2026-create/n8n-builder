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

/** Polished marble slabs (2×2 slabs per texture) with soft veining. `dark` = Nero Marquina, otherwise warm cream. */
export function marble(repeat: [number, number], dark = false) {
  const W = 1024, half = W / 2;
  const { c, g } = canvas(W, W);
  const R = rand(dark ? 31 : 17);
  for (let ty = 0; ty < 2; ty++) for (let tx = 0; tx < 2; tx++) {
    g.save();
    g.beginPath(); g.rect(tx * half, ty * half, half, half); g.clip();
    const b = dark ? 20 + R() * 8 : 231 + R() * 9;
    g.fillStyle = dark ? `rgb(${b},${b},${b + 3})` : `rgb(${b + 5},${b},${b - 10})`;
    g.fillRect(tx * half, ty * half, half, half);
    for (let k = 0; k < 26; k++) { // soft clouds
      const x = tx * half + R() * half, y = ty * half + R() * half, r = 60 + R() * 170;
      const grd = g.createRadialGradient(x, y, 0, x, y, r);
      const al = 0.05 + R() * 0.09;
      grd.addColorStop(0, dark ? `rgba(74,76,86,${al})` : `rgba(${R() > 0.5 ? '255,255,255' : '198,184,164'},${al})`);
      grd.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grd; g.fillRect(x - r, y - r, r * 2, r * 2);
    }
    const ang0 = R() * Math.PI;
    const cx = tx * half + half / 2, cy = ty * half + half / 2;
    for (let v = 0; v < 8; v++) { // veins
      let an = ang0 + (R() - 0.5) * 0.9;
      const off = (R() - 0.5) * half * 1.2, main = v < 2;
      let x = cx - Math.cos(an) * 420 - Math.sin(an) * off, y = cy - Math.sin(an) * 420 + Math.cos(an) * off;
      const col = dark ? `rgba(236,232,224,${main ? 0.7 : 0.28})` : (R() > 0.4 ? `rgba(122,114,106,${main ? 0.42 : 0.2})` : `rgba(178,142,86,${main ? 0.45 : 0.22})`);
      g.strokeStyle = col; g.shadowColor = col; g.shadowBlur = main ? 7 : 2;
      g.lineWidth = main ? 1.4 + R() * 2.2 : 0.6 + R();
      g.beginPath(); g.moveTo(x, y);
      for (let st = 0; st < 38; st++) { an += (R() - 0.5) * 0.5; x += Math.cos(an) * 24; y += Math.sin(an) * 24; g.lineTo(x, y); }
      g.stroke();
    }
    g.restore();
  }
  g.shadowBlur = 0;
  g.strokeStyle = dark ? 'rgba(0,0,0,0.85)' : 'rgba(150,138,120,0.5)';
  g.lineWidth = 2;
  for (const q of [1, half, W - 1]) { g.beginPath(); g.moveTo(q, 0); g.lineTo(q, W); g.stroke(); g.beginPath(); g.moveTo(0, q); g.lineTo(W, q); g.stroke(); }
  return tex(c, repeat);
}

/** Walnut chevron parquet ("point de Hongrie"). */
export function chevron(repeat: [number, number]) {
  const W = 1024, cols = 8, cw = W / cols, ph = 32, rows = W / ph;
  const { c, g } = canvas(W, W);
  const R = rand(13);
  for (let col = 0; col < cols; col++) {
    const tint = Array.from({ length: rows }, () => R());
    g.save();
    g.beginPath(); g.rect(col * cw, 0, cw, W); g.clip();
    g.transform(1, col % 2 ? 1 : -1, 0, 1, col * cw, 0);
    for (let row = -6; row < rows + 6; row++) {
      const t = tint[((row % rows) + rows) % rows];
      g.fillStyle = `rgb(${98 + t * 34},${62 + t * 24},${38 + t * 16})`;
      g.fillRect(0, row * ph, cw, ph);
      for (let k = 0; k < 5; k++) {
        g.strokeStyle = `rgba(40,22,10,${0.08 + R() * 0.12})`; g.lineWidth = 0.6 + R() * 1.2;
        const y = row * ph + 3 + R() * (ph - 6);
        g.beginPath(); g.moveTo(0, y); g.lineTo(cw, y + (R() - 0.5) * 3); g.stroke();
      }
      g.fillStyle = 'rgba(28,15,8,0.6)'; g.fillRect(0, row * ph, cw, 1.5);
    }
    g.restore();
    g.fillStyle = 'rgba(28,15,8,0.6)'; g.fillRect(col * cw, 0, 1.5, W);
  }
  return tex(c, repeat);
}

/** Fluted (ribbed) wood wall panelling: colour map + matching normal map. 4 ribs per texture. */
export function fluted(base = '#6a442a') {
  const W = 256, H = 256, n = 4, fw = W / n;
  const { c, g } = canvas(W, H);
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  const R = rand(23);
  for (let k = 0; k < 90; k++) { // vertical grain
    g.strokeStyle = `rgba(30,16,8,${0.05 + R() * 0.1})`; g.lineWidth = 0.5 + R() * 1.5;
    const x = R() * W;
    g.beginPath(); g.moveTo(x, 0); g.lineTo(x + (R() - 0.5) * 3, H); g.stroke();
  }
  for (let i = 0; i < n; i++) {
    const grd = g.createLinearGradient(i * fw, 0, (i + 1) * fw, 0);
    grd.addColorStop(0, 'rgba(0,0,0,0.5)'); grd.addColorStop(0.18, 'rgba(0,0,0,0.12)');
    grd.addColorStop(0.42, 'rgba(255,235,205,0.12)'); grd.addColorStop(0.8, 'rgba(0,0,0,0.16)'); grd.addColorStop(1, 'rgba(0,0,0,0.55)');
    g.fillStyle = grd; g.fillRect(i * fw, 0, fw, H);
  }
  const nc = canvas(W, 4);
  const img = nc.g.createImageData(W, 4);
  for (let x = 0; x < W; x++) {
    const t = (x % fw) / fw;
    const slope = Math.cos(Math.PI * t) * 1.6;
    const inv = 1 / Math.hypot(slope, 1);
    for (let y = 0; y < 4; y++) {
      const o = (y * W + x) * 4;
      img.data[o] = (-slope * inv * 0.5 + 0.5) * 255; img.data[o + 1] = 128; img.data[o + 2] = (inv * 0.5 + 0.5) * 255; img.data[o + 3] = 255;
    }
  }
  nc.g.putImageData(img, 0, 0);
  return { map: tex(c, [1, 1]), normal: tex(nc.c, [1, 1], false) };
}

/** Bespoke rugs. */
export function rug(kind: 'navy' | 'cream' | 'greige') {
  const W = 1024, H = 512;
  const { c, g } = canvas(W, H);
  const base = kind === 'navy' ? '#222b3a' : kind === 'cream' ? '#e7dfd0' : '#cdc3b2';
  g.fillStyle = base; g.fillRect(0, 0, W, H);
  const R = rand(kind.length * 7);
  for (let i = 0; i < 30000; i++) { // pile
    const up = R() > 0.5;
    g.fillStyle = `rgba(${up ? '255,255,255' : '0,0,0'},${0.02 + R() * 0.05})`;
    g.fillRect(R() * W, R() * H, 2, 2);
  }
  if (kind === 'navy') {
    g.strokeStyle = 'rgba(214,178,104,0.16)'; g.lineWidth = 1.5;
    for (let d = -H; d < W + H; d += 64) { g.beginPath(); g.moveTo(d, 0); g.lineTo(d + H, H); g.stroke(); g.beginPath(); g.moveTo(d + H, 0); g.lineTo(d, H); g.stroke(); }
  } else {
    for (let k = 0; k < 7; k++) { // loose brush strokes
      g.strokeStyle = k % 3 === 0 ? 'rgba(176,140,84,0.3)' : `rgba(70,66,62,${0.1 + R() * 0.12})`;
      g.lineWidth = 6 + R() * 26; g.lineCap = 'round';
      g.beginPath(); g.moveTo(R() * W, R() * H);
      g.bezierCurveTo(R() * W, R() * H, R() * W, R() * H, R() * W, R() * H); g.stroke();
    }
  }
  const gold = kind === 'navy' ? '#c9a45c' : '#a88a52';
  g.strokeStyle = gold; g.lineWidth = 6; g.strokeRect(22, 22, W - 44, H - 44);
  g.lineWidth = 2; g.strokeRect(36, 36, W - 72, H - 72);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Abstract canvases for the walls (generated, no third-party artwork). */
export function art(seed: number) {
  const W = 640, H = 480;
  const { c, g } = canvas(W, H);
  const R = rand(seed * 101 + 5);
  const bg = ['#efe8dc', '#1d2532', '#e9e2d4'][seed % 3];
  g.fillStyle = bg; g.fillRect(0, 0, W, H);
  const ink = seed % 3 === 1 ? ['rgba(214,178,104,0.9)', 'rgba(236,228,214,0.75)', 'rgba(90,120,150,0.6)'] : ['rgba(30,38,52,0.85)', 'rgba(196,158,88,0.9)', 'rgba(120,96,74,0.55)'];
  for (let k = 0; k < 9; k++) {
    g.strokeStyle = ink[k % 3]; g.lineWidth = 8 + R() * 60; g.lineCap = 'round';
    g.globalAlpha = 0.55 + R() * 0.45;
    g.beginPath(); g.moveTo(R() * W, R() * H);
    g.bezierCurveTo(R() * W, R() * H, R() * W, R() * H, R() * W, R() * H); g.stroke();
  }
  g.globalAlpha = 1;
  for (let k = 0; k < 3; k++) { g.fillStyle = ink[1]; g.beginPath(); g.arc(R() * W, R() * H, 10 + R() * 34, 0, Math.PI * 2); g.fill(); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}

/** Coffered ceiling with recessed downlights (only seen from interior cameras). */
export function ceiling(repeat: [number, number]) {
  const W = 512, n = 2, cs = W / n;
  const a = canvas(W, W), e = canvas(W, W);
  a.g.fillStyle = '#f1ede4'; a.g.fillRect(0, 0, W, W);
  e.g.fillStyle = '#000'; e.g.fillRect(0, 0, W, W);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    a.g.fillStyle = '#e4dfd3'; a.g.fillRect(x * cs + 14, y * cs + 14, cs - 28, cs - 28);
    a.g.fillStyle = '#f6f3ec'; a.g.fillRect(x * cs + 22, y * cs + 22, cs - 44, cs - 44);
    for (const c2 of [a.g, e.g]) {
      const grd = c2.createRadialGradient(x * cs + cs / 2, y * cs + cs / 2, 0, x * cs + cs / 2, y * cs + cs / 2, 22);
      grd.addColorStop(0, '#fff6e2'); grd.addColorStop(0.6, '#ffe6b8'); grd.addColorStop(1, c2 === e.g ? '#000' : '#f6f3ec');
      c2.fillStyle = grd; c2.beginPath(); c2.arc(x * cs + cs / 2, y * cs + cs / 2, 22, 0, Math.PI * 2); c2.fill();
    }
  }
  a.g.strokeStyle = '#b89a5e'; a.g.lineWidth = 2;
  for (let q = 0; q <= W; q += cs) { a.g.beginPath(); a.g.moveTo(q, 0); a.g.lineTo(q, W); a.g.stroke(); a.g.beginPath(); a.g.moveTo(0, q); a.g.lineTo(W, q); a.g.stroke(); }
  return { map: tex(a.c, repeat), emissive: tex(e.c, repeat) };
}

function goldGradient(g: CanvasRenderingContext2D, y0: number, y1: number) {
  const grd = g.createLinearGradient(0, y0, 0, y1);
  grd.addColorStop(0, '#f3dc9c'); grd.addColorStop(0.45, '#d2ac5e'); grd.addColorStop(0.55, '#b48a3c'); grd.addColorStop(1, '#e6c984');
  return grd;
}

/** Brass floor medallion of the institute, inlaid in the lobby marble. */
export function medallion() {
  const W = 1024, C = W / 2;
  const { c, g } = canvas(W, W);
  g.clearRect(0, 0, W, W);
  g.strokeStyle = goldGradient(g, 0, W); g.fillStyle = goldGradient(g, 0, W);
  g.lineWidth = 12; g.beginPath(); g.arc(C, C, 494, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 4; g.beginPath(); g.arc(C, C, 470, 0, Math.PI * 2); g.stroke();
  g.beginPath(); g.arc(C, C, 352, 0, Math.PI * 2); g.stroke();
  g.lineWidth = 3;
  for (let i = 0; i < 16; i++) { // compass rays
    const an = (i / 16) * Math.PI * 2, r0 = i % 2 ? 250 : 190;
    g.beginPath(); g.moveTo(C + Math.cos(an) * r0, C + Math.sin(an) * r0); g.lineTo(C + Math.cos(an) * 340, C + Math.sin(an) * 340); g.stroke();
  }
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.font = '700 250px Georgia, "Times New Roman", serif';
  g.fillText('AI', C, C + 8);
  const arc = (text: string, radius: number, font: string, top: boolean, spacing: number) => {
    g.font = font;
    const widths = [...text].map((ch) => g.measureText(ch).width + spacing);
    const total = widths.reduce((x, y) => x + y, 0);
    let an = -total / radius / 2;
    [...text].forEach((ch, i) => {
      const w = widths[i]; an += w / radius / 2;
      g.save();
      if (top) { g.translate(C + Math.sin(an) * radius, C - Math.cos(an) * radius); g.rotate(an); }
      else { g.translate(C - Math.sin(an) * radius, C + Math.cos(an) * radius); g.rotate(-an); }
      g.fillText(ch, 0, 0); g.restore();
      an += w / radius / 2;
    });
  };
  arc('AI디지털미래교육연구소', 410, '700 76px "Noto Sans KR", "Malgun Gothic", Arial, sans-serif', true, 10);
  arc('THE FUTURE OF WORK · GANGNAM SEOUL', 412, '600 46px Georgia, serif', false, 6);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

/** Gangnam skyline at golden hour, seen through the window wall. */
export function skyline() {
  const W = 4096, H = 1024;
  const { c, g } = canvas(W, H);
  const sky = g.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, '#5d8dc9'); sky.addColorStop(0.42, '#a6c0dc'); sky.addColorStop(0.68, '#f1cfa8'); sky.addColorStop(0.86, '#fbe2c2'); sky.addColorStop(1, '#f4e3cf');
  g.fillStyle = sky; g.fillRect(0, 0, W, H);
  const sun = g.createRadialGradient(W * 0.3, H * 0.7, 0, W * 0.3, H * 0.7, 720);
  sun.addColorStop(0, 'rgba(255,244,214,0.95)'); sun.addColorStop(0.25, 'rgba(255,226,170,0.55)'); sun.addColorStop(1, 'rgba(255,226,170,0)');
  g.fillStyle = sun; g.fillRect(0, 0, W, H);
  const R = rand(21);
  for (let k = 0; k < 9; k++) { // thin clouds
    const x = R() * W, y = 120 + R() * 380, w = 300 + R() * 600;
    const grd = g.createLinearGradient(x, 0, x + w, 0);
    grd.addColorStop(0, 'rgba(255,238,220,0)'); grd.addColorStop(0.5, 'rgba(255,232,208,0.55)'); grd.addColorStop(1, 'rgba(255,238,220,0)');
    g.fillStyle = grd; g.fillRect(x, y, w, 8 + R() * 16);
  }
  for (const [yb, amp, col] of [[0.7, 70, 'rgba(142,150,182,0.6)'], [0.745, 46, 'rgba(126,134,166,0.72)']] as [number, number, string][]) { // distant hills
    g.fillStyle = col; g.beginPath(); g.moveTo(0, H);
    for (let x = 0; x <= W; x += 32) g.lineTo(x, H * yb - (Math.sin(x * 0.0021 + yb * 40) * 0.5 + Math.sin(x * 0.0057) * 0.3 + 0.6) * amp);
    g.lineTo(W, H); g.fill();
  }
  g.fillStyle = 'rgba(118,126,158,0.8)'; g.fillRect(W * 0.615, H * 0.56, 5, 110); g.fillRect(W * 0.615 - 7, H * 0.6, 19, 10); // hilltop tower
  for (let x = 0; x < W;) { // far, hazy district
    const w = 50 + R() * 120, h = 130 + R() * 260;
    g.fillStyle = `rgba(${132 + R() * 20},${140 + R() * 18},${172 + R() * 14},0.88)`;
    g.fillRect(x, H - h - 150, w, h + 150);
    x += w + R() * 8;
  }
  const tower = (x: number, w: number, h: number, taper = 0) => {
    const top = H - h;
    const v = 56 + R() * 34;
    const grd = g.createLinearGradient(x, top, x + w, top);
    grd.addColorStop(0, `rgb(${v + 96},${v + 70},${v + 44})`); // sunlit edge
    grd.addColorStop(0.16, `rgb(${v + 22},${v + 30},${v + 48})`);
    grd.addColorStop(1, `rgb(${v - 8},${v + 2},${v + 22})`);
    g.fillStyle = grd;
    g.beginPath(); g.moveTo(x, H); g.lineTo(x + w * taper, top); g.lineTo(x + w - w * taper, top); g.lineTo(x + w, H); g.fill();
    for (let yy = top + 16; yy < H - 8; yy += 20) {
      const inset = taper ? w * taper * (1 - (yy - top) / h) : 0;
      for (let xx = x + inset + 8; xx < x + w - inset - 12; xx += 16) {
        const q = R();
        g.fillStyle = q > 0.62 ? `rgba(255,${206 + R() * 30},${140 + R() * 40},${0.7 + R() * 0.3})` : q > 0.5 ? 'rgba(210,228,246,0.5)' : 'rgba(34,46,70,0.5)';
        g.fillRect(xx, yy, 9, 11);
      }
    }
    if (R() > 0.55) { g.fillStyle = ['#ff5a4d', '#4db8ff', '#ffd27a', '#ffffff'][Math.floor(R() * 4)]; g.fillRect(x + w * 0.2, top + 4, w * 0.6, 6); }
  };
  for (let x = -60; x < W;) { const w = 110 + R() * 210; tower(x, w, 280 + R() * 430); x += w + 16 + R() * 44; }
  tower(W * 0.77, 150, 930, 0.3); // super-tall tapered tower
  g.fillStyle = 'rgb(120,104,92)'; g.fillRect(W * 0.77 + 73, H - 990, 4, 64);
  tower(W * 0.19, 170, 780, 0.06);
  for (let x = -30; x < W;) { const w = 150 + R() * 260; tower(x, w, 110 + R() * 190); x += w + 8 + R() * 30; }
  const haze = g.createLinearGradient(0, H * 0.6, 0, H);
  haze.addColorStop(0, 'rgba(250,226,196,0)'); haze.addColorStop(1, 'rgba(250,226,196,0.38)');
  g.fillStyle = haze; g.fillRect(0, H * 0.6, W, H * 0.4);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Rooftops and avenues far below the windows. */
export function cityGround() {
  const W = 1024, H = 512;
  const { c, g } = canvas(W, H);
  g.fillStyle = '#6d6f76'; g.fillRect(0, 0, W, H);
  const R = rand(41);
  for (let y = 6; y < H; y += 46) for (let x = 6; x < W; x += 58) {
    const v = 120 + R() * 70;
    g.fillStyle = `rgb(${v + 14},${v + 6},${v})`;
    g.fillRect(x, y, 38 + R() * 12, 28 + R() * 10);
  }
  for (let i = 0; i < 500; i++) { g.fillStyle = R() > 0.5 ? 'rgba(255,220,160,0.9)' : 'rgba(255,90,70,0.8)'; g.fillRect(Math.floor(R() * 18) * 58 + 50, R() * H, 2, 3); }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Backlit brass lettering for the Nero-marble feature wall behind reception. */
export function logoTexture() {
  const { c, g } = canvas(2048, 640);
  g.clearRect(0, 0, 2048, 640);
  g.textAlign = 'center';
  g.font = '700 176px "Pretendard", "Noto Sans KR", "Malgun Gothic", Arial, sans-serif';
  g.shadowColor = 'rgba(255,196,110,0.55)'; g.shadowBlur = 34; // soft halo behind…
  g.fillStyle = 'rgba(255,206,130,0.5)';
  g.fillText('AI디지털미래교육연구소', 1024, 270);
  g.shadowBlur = 0;                                            // …crisp brass letters on top
  g.fillStyle = goldGradient(g, 110, 290);
  g.fillText('AI디지털미래교육연구소', 1024, 270);
  g.shadowColor = 'rgba(255,196,110,0.5)'; g.shadowBlur = 6;
  g.fillRect(424, 330, 1200, 4);
  g.fillStyle = goldGradient(g, 380, 460);
  (g as unknown as { letterSpacing: string }).letterSpacing = '18px';
  g.font = '600 86px Georgia, "Times New Roman", serif';
  g.fillText('AI DIGITAL OFFICE', 1024, 452);
  (g as unknown as { letterSpacing: string }).letterSpacing = '10px';
  g.fillStyle = '#cdb27a';
  g.font = '500 44px Georgia, "Times New Roman", serif';
  g.fillText('THE FUTURE OF WORK  ·  GANGNAM, SEOUL', 1024, 548);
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
