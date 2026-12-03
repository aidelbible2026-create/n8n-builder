import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import { AGENT_IDS, type AgentId } from '../../shared/types';
import { AGENTS, agentLabel, withAgentNames } from '../../shared/agents';
import { CEO_SEAT, DESKS, FLOOR, MEETING_SEATS, WALLS, WALL_H, deskSeat } from './layout';
import * as TX from './textures';

/**
 * Builds the office — designed as the Gangnam flagship of AI디지털미래교육연구소:
 * polished cream marble, walnut panelling, brass detailing, cognac leather,
 * a glass boardroom / CEO suite, espresso-bar lounge, server room, golden-hour lighting.
 * Monitors and the meeting-room display are live canvas textures that show
 * what each agent is actually working on (updated from real events).
 */

export interface ScreenSurface {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
}

export interface OfficeBuild {
  group: THREE.Group;
  monitors: Record<AgentId, ScreenSurface>;
  meetingDisplay: ScreenSurface;
  /** the lettered face of each desk nameplate (redrawn when the CEO renames an employee) */
  nameplates: Record<AgentId, THREE.MeshStandardMaterial>;
  chairs: Record<string, THREE.Object3D>;
  sun: THREE.DirectionalLight;
}

function screen(w: number, h: number): ScreenSurface {
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  return { canvas, ctx, texture };
}

export function buildOffice(scene: THREE.Scene): OfficeBuild {
  const group = new THREE.Group();
  group.name = 'office';
  scene.add(group);

  const add = (o: THREE.Object3D, cast = true, receive = true) => {
    o.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = cast; m.receiveShadow = receive; } });
    group.add(o);
    return o;
  };
  const box = (w: number, h: number, d: number, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = group, rounded = 0) => {
    const g = rounded > 0 ? new RoundedBoxGeometry(w, h, d, 3, rounded) : new THREE.BoxGeometry(w, h, d);
    const m = new THREE.Mesh(g, mat);
    m.position.set(x, y, z);
    m.castShadow = true; m.receiveShadow = true;
    parent.add(m);
    return m;
  };

  // ── materials — Gangnam flagship palette: cream marble · walnut · brass · cognac leather · deep navy
  const floorMat = new THREE.MeshStandardMaterial({ map: TX.marble([11.67, 7.5]), roughness: 0.17, metalness: 0.0, envMapIntensity: 1.15 });
  const neroTex = TX.marble([1, 1], true);
  const nero = new THREE.MeshStandardMaterial({ map: neroTex, roughness: 0.14, metalness: 0.05, envMapIntensity: 1.2 });
  const creamStone = new THREE.MeshStandardMaterial({ map: TX.marble([2, 1]), roughness: 0.35 });
  const parquet = new THREE.MeshStandardMaterial({ map: TX.chevron([4, 3.5]), roughness: 0.32, envMapIntensity: 0.9 });
  const carpetMeeting = new THREE.MeshStandardMaterial({ map: TX.carpet('#2c3442', [6, 5]), roughness: 0.97 });
  const tileMat = new THREE.MeshStandardMaterial({ map: TX.tiles([6, 6]), color: '#5c6470', roughness: 0.22, metalness: 0.2 });
  const plaster = new THREE.MeshStandardMaterial({ color: '#ebe5da', roughness: 0.92 });
  const fl = TX.fluted();
  const flutedMat = (len: number, tint = '#ffffff') => {
    const map = fl.map.clone(), normalMap = fl.normal.clone();
    for (const t of [map, normalMap]) { t.repeat.set(Math.max(1, Math.round(len / 0.4)), 1); t.needsUpdate = true; }
    return new THREE.MeshStandardMaterial({ map, normalMap, normalScale: new THREE.Vector2(0.9, 0.9), color: tint, roughness: 0.42 });
  };
  const glassMat = new THREE.MeshPhysicalMaterial({ color: '#e6eef0', transparent: true, opacity: 0.14, roughness: 0.03, metalness: 0.0, envMapIntensity: 1.8, depthWrite: false, side: THREE.DoubleSide });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#3b2f22', roughness: 0.32, metalness: 0.9 }); // dark bronze
  const brass = new THREE.MeshStandardMaterial({ color: '#c8a35a', roughness: 0.26, metalness: 1.0, envMapIntensity: 1.3 });
  const walnutMat = new THREE.MeshStandardMaterial({ map: TX.walnut(), roughness: 0.3, metalness: 0.0 });
  const steel = new THREE.MeshStandardMaterial({ color: '#c3c6cb', roughness: 0.22, metalness: 0.95 });
  const blackMetal = new THREE.MeshStandardMaterial({ color: '#17181b', roughness: 0.38, metalness: 0.75 });
  const blackStone = new THREE.MeshStandardMaterial({ color: '#1b1b1d', roughness: 0.3 });
  const creamLeather = new THREE.MeshPhysicalMaterial({ color: '#d8ccb8', roughness: 0.5, clearcoat: 0.25, clearcoatRoughness: 0.5 });
  const cognac = new THREE.MeshPhysicalMaterial({ color: '#8a4f2b', roughness: 0.42, clearcoat: 0.4, clearcoatRoughness: 0.35 });
  const blackLeather = new THREE.MeshPhysicalMaterial({ color: '#1c1a19', roughness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.4 });
  const boucle = new THREE.MeshStandardMaterial({ map: TX.fabricNoise('#e7e0d3'), roughness: 0.98 });
  const velvet = new THREE.MeshStandardMaterial({ map: TX.fabricNoise('#2e4a40'), roughness: 0.9 });
  const glow = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffe6bd', emissiveIntensity: 2.4 });
  const cove = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#ffd9a0', emissiveIntensity: 1.5 });
  const coolGlow = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#69b7ff', emissiveIntensity: 2.2 });

  // ── floor: polished marble, parquet / carpet zones, bespoke rugs, brass inlays
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.maxX - FLOOR.minX, FLOOR.maxZ - FLOOR.minZ), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  const zone = (mat: THREE.Material, x0: number, z0: number, x1: number, z1: number, y = 0.005) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2, y, (z0 + z1) / 2);
    m.receiveShadow = true;
    group.add(m);
    return m;
  };
  const rugMat = (kind: 'navy' | 'cream' | 'greige') => new THREE.MeshStandardMaterial({ map: TX.rug(kind), roughness: 1 });
  zone(carpetMeeting, -14, -9, -6, -2);
  zone(parquet, 6, -9, 14, -2);           // CEO office
  zone(parquet, -14, 1.5, -6, 9);         // lounge
  zone(tileMat, 8, 2.5, 14, 9);
  zone(rugMat('navy'), -5.4, -6.7, 5.4, -1.7, 0.011);     // work area
  zone(rugMat('cream'), -11.4, 4.3, -7.3, 7.3, 0.011);    // lounge
  zone(rugMat('greige'), 8.7, -6.0, 13.3, -3.3, 0.011);   // CEO office
  const inlay = (x0: number, z0: number, x1: number, z1: number) => { const m = box(Math.abs(x1 - x0) + 0.03, 0.012, Math.abs(z1 - z0) + 0.03, brass, (x0 + x1) / 2, 0.006, (z0 + z1) / 2); m.castShadow = false; };
  inlay(-14, 1.5, -6, 1.5); inlay(-6, 1.5, -6, 9);   // lounge border
  inlay(-2.6, 0.4, -2.6, 8.8); inlay(2.6, 0.4, 2.6, 8.8); // lobby avenue
  inlay(-2.6, 0.4, 2.6, 0.4);
  const med = zone(new THREE.MeshStandardMaterial({ map: TX.medallion(), transparent: true, roughness: 0.3, metalness: 0.85, envMapIntensity: 1.3, depthWrite: false }), -1.7, 1.8, 1.7, 5.2, 0.012);
  med.renderOrder = 1;

  // ── walls
  for (const w of WALLS) {
    const [ax, az] = w.a, [bx, bz] = w.b;
    const len = Math.hypot(bx - ax, bz - az);
    const cx = (ax + bx) / 2, cz = (az + bz) / 2;
    const ang = Math.atan2(bz - az, bx - ax);
    const seg = new THREE.Group();
    seg.position.set(cx, 0, cz);
    seg.rotation.y = -ang;
    group.add(seg);
    if (w.kind === 'solid') {
      const south = az === FLOOR.maxZ && bz === FLOOR.maxZ;
      const server = az === 2.5 && bz === 2.5;
      box(len, WALL_H, 0.16, south ? plaster : flutedMat(len, server ? '#6f7178' : '#ffffff'), 0, WALL_H / 2, 0, seg);
      box(len, 0.12, 0.19, blackStone, 0, 0.06, 0, seg);
      box(len, 0.025, 0.185, brass, 0, 2.78, 0, seg);
      box(len, 0.05, 0.2, cove, 0, WALL_H - 0.025, 0, seg).castShadow = false;
    } else {
      const isWin = w.kind === 'window';
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(len, WALL_H), glassMat);
      gl.position.y = WALL_H / 2;
      gl.renderOrder = 2;
      seg.add(gl);
      const step = isWin ? 1.75 : 1.5;
      for (let s = -len / 2; s <= len / 2 + 0.01; s += step) box(0.04, WALL_H, isWin ? 0.12 : 0.05, frameMat, s, WALL_H / 2, 0, seg);
      box(len, 0.06, 0.08, frameMat, 0, 0.03, 0, seg);
      box(len, 0.06, 0.08, frameMat, 0, WALL_H - 0.03, 0, seg);
      if (!isWin) {
        // reeded-glass privacy band with brass rails
        const band = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.42), new THREE.MeshStandardMaterial({ color: '#f6efe2', transparent: true, opacity: 0.4, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false }));
        band.position.y = 1.2; band.position.z = 0.005; band.renderOrder = 3;
        seg.add(band);
        for (const y of [0.99, 1.41]) box(len, 0.012, 0.03, brass, 0, y, 0, seg).castShadow = false;
      } else {
        box(len, 0.5, 0.28, nero, 0, 0.25, 0.14, seg); // window sill bench
        box(len, 0.02, 0.3, brass, 0, 0.51, 0.14, seg);
      }
    }
  }
  // brass door portals (inside the wall line, so they never block walking)
  const portal = (x: number, z0: number, z1: number) => {
    for (const z of [z0, z1]) box(0.09, 2.4, 0.09, brass, x, 1.2, z);
    box(0.09, 0.09, z1 - z0 + 0.09, brass, x, 2.4, (z0 + z1) / 2);
    const tr = new THREE.Mesh(new THREE.PlaneGeometry(z1 - z0, WALL_H - 2.45), glassMat);
    tr.position.set(x, 2.45 + (WALL_H - 2.45) / 2, (z0 + z1) / 2); tr.rotation.y = Math.PI / 2; tr.renderOrder = 2;
    group.add(tr);
  };
  portal(-6, -4.7, -2.9); portal(6, -4.7, -2.9); portal(8, 4.4, 6.2);

  // Nero-marble feature wall with backlit brass lettering, behind reception
  const fw = new THREE.MeshStandardMaterial({ map: TX.marble([3, 1], true), roughness: 0.16, envMapIntensity: 1.2 });
  box(9.5, WALL_H, 0.06, fw, 0, WALL_H / 2, 8.9);
  for (const sx of [-4.78, 4.78]) box(0.06, WALL_H, 0.08, brass, sx, WALL_H / 2, 8.88);
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(6.6, 2.06), new THREE.MeshBasicMaterial({ map: TX.logoTexture(), transparent: true, depthWrite: false }));
  logo.position.set(0, 1.95, 8.86);
  logo.rotation.y = Math.PI;
  group.add(logo);
  box(9.4, 0.04, 0.05, cove, 0, WALL_H - 0.06, 8.85).castShadow = false;

  // coffered ceiling — faces down, so the bird's-eye camera still looks straight into the office
  const ceilTex = TX.ceiling([14, 9]);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.maxX - FLOOR.minX, FLOOR.maxZ - FLOOR.minZ), new THREE.MeshStandardMaterial({ map: ceilTex.map, emissive: '#ffffff', emissiveMap: ceilTex.emissive, emissiveIntensity: 1.6, roughness: 0.95 }));
  ceil.rotation.x = Math.PI / 2;
  ceil.position.y = WALL_H;
  group.add(ceil);

  // Gangnam at golden hour
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(104, 26), new THREE.MeshBasicMaterial({ map: TX.skyline(), fog: false }));
  sky.position.set(0, -0.5, -40); // high floor: the horizon of tower tops sits near eye level
  group.add(sky);
  const groundTex = TX.cityGround();
  groundTex.wrapS = groundTex.wrapT = THREE.RepeatWrapping; groundTex.repeat.set(7, 5);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(420, 300), new THREE.MeshBasicMaterial({ map: groundTex, color: '#b9a999' }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(0, -42, -20);
  group.add(ground);

  // ── light fittings
  const linearPendant = (x: number, z: number, len: number, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 2.55, z); g.rotation.y = rotY;
    box(len, 0.045, 0.07, brass, 0, 0.03, 0, g);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(len - 0.04, 0.012, 0.05), glow);
    strip.position.y = 0.002; g.add(strip);
    for (const s of [-1, 1]) box(0.008, WALL_H - 2.6, 0.008, brass, s * len * 0.4, (WALL_H - 2.6) / 2 + 0.05, 0, g);
    group.add(g);
  };
  const ringChandelier = (x: number, z: number, radii: number[], y0 = 2.5) => {
    radii.forEach((r, i) => {
      const y = y0 - i * 0.2;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(r, 0.022, 8, 56), brass);
      ring.rotation.x = Math.PI / 2; ring.position.set(x, y, z); ring.castShadow = true;
      const lit = new THREE.Mesh(new THREE.TorusGeometry(r - 0.012, 0.012, 6, 56), glow);
      lit.rotation.x = Math.PI / 2; lit.position.set(x, y - 0.022, z);
      group.add(ring, lit);
      for (let k = 0; k < 3; k++) { const a = (k / 3) * Math.PI * 2 + i; box(0.005, WALL_H - y, 0.005, brass, x + Math.cos(a) * r, y + (WALL_H - y) / 2, z + Math.sin(a) * r).castShadow = false; }
    });
  };
  const globeCluster = (x: number, z: number, n: number) => {
    const glass = new THREE.MeshStandardMaterial({ color: '#fff3dc', emissive: '#ffdca6', emissiveIntensity: 1.7, roughness: 0.2 });
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2, r = i === 0 ? 0 : 0.36;
      const y = 2.05 + ((i * 7) % 5) * 0.11;
      const gl = new THREE.Mesh(new THREE.SphereGeometry(0.1, 20, 14), glass);
      gl.position.set(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
      group.add(gl);
      box(0.006, WALL_H - y - 0.1, 0.006, brass, gl.position.x, y + 0.1 + (WALL_H - y - 0.1) / 2, gl.position.z).castShadow = false;
    }
  };
  for (const z of [-5.6, -2.8]) linearPendant(0, z, 8.2);
  linearPendant(-10, -5.5, 3.6);
  ringChandelier(0, 3.5, [1.0, 0.68, 0.4], 2.8);
  ringChandelier(10.9, -5.0, [0.6, 0.38], 2.55);
  globeCluster(-8.8, 5.9, 7);
  linearPendant(11, 5.8, 3, Math.PI / 2);

  // framed art (generated abstracts)
  const framed = (seed: number, x: number, y: number, z: number, rotY: number, w = 1.8, h = 1.3) => {
    const g = new THREE.Group();
    g.position.set(x, y, z); g.rotation.y = rotY;
    box(w + 0.07, h + 0.07, 0.035, brass, 0, 0, 0, g).castShadow = false;
    const p = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshStandardMaterial({ map: TX.art(seed), roughness: 0.8 }));
    p.position.z = 0.019; g.add(p);
    group.add(g);
  };
  framed(0, -13.9, 1.75, -0.25, Math.PI / 2, 2.2, 1.4);
  framed(1, 13.9, 1.75, 0.2, -Math.PI / 2, 2.4, 1.5);
  framed(2, 13.9, 1.8, -5.2, -Math.PI / 2, 2.0, 1.3);
  framed(3, -9.0, 1.95, 8.9, Math.PI, 2.6, 1.3);
  framed(4, 4.5, 1.85, 8.9 - 0.02, Math.PI, 1.5, 1.1);

  // ── desks: walnut tops on brass frames, leather pads, reeded-glass divider
  const chairs: Record<string, THREE.Object3D> = {};
  const monitors = {} as Record<AgentId, ScreenSurface>;
  const nameplates = {} as Record<AgentId, THREE.MeshStandardMaterial>;
  const padMat = new THREE.MeshStandardMaterial({ color: '#1e1b19', roughness: 0.7 });
  const reeded = new THREE.MeshPhysicalMaterial({ color: '#efe6d6', transparent: true, opacity: 0.5, roughness: 0.55 });
  for (const d of DESKS) {
    const g = new THREE.Group();
    g.position.set(d.cx, 0, d.cz);
    group.add(g);
    box(1.6, 0.045, 0.8, walnutMat, 0, 0.7375, 0, g, 0.012);
    box(1.52, 0.02, 0.72, brass, 0, 0.705, 0, g);
    for (const sx of [-0.74, 0.74]) {
      for (const sz of [-0.33, 0.33]) box(0.035, 0.7, 0.035, brass, sx, 0.35, sz, g);
      box(0.035, 0.035, 0.7, brass, sx, 0.02, 0, g);
    }
    box(0.72, 0.004, 0.34, padMat, 0, 0.762, -d.facing * 0.2, g).castShadow = false;
    if (d.facing === 1) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.4, 0.02), reeded);
      p.position.set(0, 0.97, 0.4);
      g.add(p);
      box(1.6, 0.015, 0.03, brass, 0, 1.175, 0.4, g);
    }
    // monitor(s)
    const s = screen(640, 360);
    monitors[d.agent] = s;
    const mon = new THREE.Group();
    mon.position.set(0, 0.76, d.facing * 0.12);
    mon.rotation.y = d.facing === 1 ? Math.PI : 0;
    g.add(mon);
    box(0.22, 0.015, 0.16, steel, 0, 0.008, 0, mon);
    box(0.04, 0.3, 0.03, steel, 0, 0.16, -0.03, mon);
    box(0.62, 0.37, 0.025, blackMetal, 0, 0.42, 0, mon, 0.006);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.595, 0.335), new THREE.MeshStandardMaterial({ map: s.texture, emissive: '#ffffff', emissiveMap: s.texture, emissiveIntensity: 0.9, roughness: 0.25 }));
    scr.position.set(0, 0.42, 0.0135);
    mon.add(scr);
    const m2 = new THREE.Group();
    m2.position.set(d.facing * -0.5, 0.76, d.facing * 0.14);
    m2.rotation.y = (d.facing === 1 ? Math.PI : 0) + d.facing * -0.35;
    g.add(m2);
    box(0.16, 0.012, 0.12, steel, 0, 0.006, 0, m2);
    box(0.03, 0.26, 0.025, steel, 0, 0.14, -0.02, m2);
    box(0.5, 0.31, 0.022, blackMetal, 0, 0.37, 0, m2, 0.005);
    const scr2 = new THREE.Mesh(new THREE.PlaneGeometry(0.475, 0.28), new THREE.MeshStandardMaterial({ color: '#0b1220', emissive: '#1e293b', emissiveIntensity: 0.6, roughness: 0.3 }));
    scr2.position.set(0, 0.37, 0.012);
    m2.add(scr2);
    // keyboard & mouse
    const kb = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.02, 0.14, 2, 0.006), new THREE.MeshStandardMaterial({ map: TX.keyboardTexture(), roughness: 0.6 }));
    kb.position.set(0, 0.773, -d.facing * 0.24);
    kb.rotation.y = d.facing === 1 ? Math.PI : 0;
    kb.castShadow = true;
    g.add(kb);
    box(0.06, 0.03, 0.1, blackMetal, d.facing * -0.33, 0.777, -d.facing * 0.24, g, 0.012);
    // personal items: cup, notebook, plant, brass nameplate
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.1, 18), new THREE.MeshStandardMaterial({ color: AGENTS[d.agent].appearance.accent, roughness: 0.3 }));
    mug.position.set(d.facing * 0.6, 0.81, -d.facing * 0.05); mug.castShadow = true; g.add(mug);
    const papers = box(0.21, 0.016, 0.297, blackLeather, d.facing * 0.45, 0.768, -d.facing * 0.18, g, 0.004);
    papers.rotation.y = 0.15;
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.1, 16), brass);
    pot.position.set(d.facing * -0.7, 0.81, d.facing * 0.25); g.add(pot);
    addFoliage(g, d.facing * -0.7, 0.88, d.facing * 0.25, 0.12, 6);
    nameplates[d.agent] = new THREE.MeshStandardMaterial({ map: nameplateTexture(d.agent), roughness: 0.4 });
    const np = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.012), [brass, brass, brass, brass, nameplates[d.agent], brass]);
    np.position.set(d.facing * 0.2, 0.805, -d.facing * 0.37);
    np.rotation.y = d.facing === 1 ? 0 : Math.PI;
    g.add(np);

    const seat = deskSeat(d.agent);
    const ch = officeChair(creamLeather, blackMetal, steel);
    ch.position.set(seat.x, 0, seat.z);
    ch.rotation.y = seat.face;
    add(ch);
    chairs[`desk_${d.agent}`] = ch;
  }

  // ── boardroom: Nero-marble table on walnut plinths
  const mt = new THREE.Group();
  mt.position.set(-10, 0, -5.5);
  group.add(mt);
  box(4.2, 0.05, 1.6, nero, 0, 0.745, 0, mt, 0.02);
  box(4.1, 0.018, 1.5, brass, 0, 0.712, 0, mt);
  for (const sx of [-1.3, 1.3]) { box(0.55, 0.68, 1.0, flutedMat(0.8), sx, 0.36, 0, mt); box(0.6, 0.03, 1.05, brass, sx, 0.015, 0, mt); }
  for (let i = 0; i < 4; i++) box(0.24, 0.012, 0.17, blackLeather, -1.2 + i * 0.8, 0.776, (i % 2 ? 0.45 : -0.45), mt, 0.004);
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.1, 0.07, 28, 1, true), brass);
  bowl.position.set(0, 0.805, 0); (bowl.material as THREE.Material).side = THREE.DoubleSide; mt.add(bowl);
  MEETING_SEATS.forEach((s, i) => {
    const ch = officeChair(creamLeather, blackMetal, steel, true);
    ch.position.set(s.x, 0, s.z);
    ch.rotation.y = s.face;
    add(ch);
    chairs[`meeting_${i}`] = ch;
  });
  const md = screen(1280, 720);
  const disp = new THREE.Group();
  disp.position.set(-13.85, 1.6, -5.5);
  disp.rotation.y = Math.PI / 2;
  group.add(disp);
  box(3.3, 1.9, 0.06, blackMetal, 0, 0, 0, disp, 0.01);
  box(3.36, 1.96, 0.03, brass, 0, 0, -0.02, disp);
  const dscr = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.8), new THREE.MeshStandardMaterial({ map: md.texture, emissive: '#ffffff', emissiveMap: md.texture, emissiveIntensity: 1.0, roughness: 0.2 }));
  dscr.position.z = 0.032;
  disp.add(dscr);
  box(1.6, 0.6, 0.45, walnutMat, -13.6, 0.3, -2.9).castShadow = true; // credenza
  box(1.62, 0.03, 0.47, nero, -13.6, 0.615, -2.9);
  addPlant(group, -6.6, -8.4, 1.3);

  // ── CEO office
  const ceo = new THREE.Group();
  group.add(ceo);
  box(2.4, 0.06, 0.9, nero, 11, 0.75, -6.45, ceo, 0.015);
  box(2.3, 0.7, 0.05, walnutMat, 11, 0.37, -6.05, ceo);
  box(2.3, 0.014, 0.01, brass, 11, 0.5, -6.02, ceo);
  for (const sx of [9.85, 12.15]) { box(0.06, 0.72, 0.85, walnutMat, sx, 0.36, -6.45, ceo); box(0.07, 0.03, 0.86, brass, sx, 0.015, -6.45, ceo); }
  const exec = officeChair(cognac, blackMetal, steel, false, true);
  exec.position.set(CEO_SEAT.x, 0, CEO_SEAT.z); exec.rotation.y = CEO_SEAT.face;
  add(exec);
  chairs['ceo'] = exec;
  for (const x of [10.4, 11.6]) {
    const v = officeChair(cognac, blackMetal, steel, true);
    v.position.set(x, 0, -4.6); v.rotation.y = Math.PI;
    add(v);
  }
  // laptop, brass desk lamp, nameplate
  box(0.34, 0.015, 0.24, steel, 11, 0.79, -6.6, ceo, 0.004);
  const lid = box(0.34, 0.22, 0.012, steel, 11, 0.9, -6.72, ceo, 0.004);
  lid.rotation.x = -0.25;
  box(0.14, 0.015, 0.14, brass, 11.9, 0.79, -6.5, ceo);
  box(0.014, 0.34, 0.014, brass, 11.9, 0.96, -6.5, ceo);
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.11, 0.12, 20), new THREE.MeshStandardMaterial({ color: '#fff3dc', emissive: '#ffd9a0', emissiveIntensity: 1.4, roughness: 0.6 }));
  shade.position.set(11.9, 1.17, -6.5); ceo.add(shade);
  const ceoTex = TX.labelTexture([{ text: '대표이사 양일동', font: '700 60px "Noto Sans KR", Arial', color: '#f3dc9c' }, { text: 'CEO · AI디지털미래교육연구소', font: '500 30px "Noto Sans KR", Arial', color: '#d8ccb8' }], 512, 160, '#17181b');
  const cnp = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.11, 0.014), [brass, brass, brass, brass, new THREE.MeshStandardMaterial({ map: ceoTex, roughness: 0.4 }), brass]);
  cnp.position.set(11, 0.84, -6.05);
  group.add(cnp);
  bookshelf(group, 11, -8.78, 4.0, walnutMat, 0, glow);
  sofa(group, 6.9, -7.4, 2.2, Math.PI / 2, cognac, brass);
  addPlant(group, 13.4, -2.6, 1.5);
  addPlant(group, 6.6, -8.6, 1.1);
  // arc floor lamp in the corner
  box(0.3, 0.03, 0.3, nero, 13.5, 0.015, -8.5);
  box(0.02, 1.7, 0.02, brass, 13.5, 0.86, -8.5);
  const lampShade = new THREE.Mesh(new THREE.SphereGeometry(0.14, 20, 14), new THREE.MeshStandardMaterial({ color: '#fff3dc', emissive: '#ffd9a0', emissiveIntensity: 1.5 }));
  lampShade.position.set(13.5, 1.78, -8.5); group.add(lampShade);

  // ── lounge & espresso bar
  sofa(group, -9.0, 7.95, 3.4, Math.PI, boucle, brass, velvet);
  sofa(group, -6.55, 5.9, 2.8, -Math.PI / 2, velvet, brass, boucle);
  box(1.6, 0.04, 1.0, nero, -8.8, 0.42, 5.9, group, 0.015);
  box(1.5, 0.02, 0.9, brass, -8.8, 0.39, 5.9);
  for (const [x, z] of [[-9.5, 5.5], [-8.1, 5.5], [-9.5, 6.3], [-8.1, 6.3]]) box(0.03, 0.38, 0.03, brass, x, 0.19, z);
  box(0.3, 0.05, 0.22, new THREE.MeshStandardMaterial({ color: '#efe8dc', roughness: 0.8 }), -9.1, 0.465, 5.8);
  box(0.26, 0.04, 0.19, new THREE.MeshStandardMaterial({ color: '#27364a', roughness: 0.8 }), -9.1, 0.51, 5.8).rotation.y = 0.2;
  const vase = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.08, 0.26, 18), brass);
  vase.position.set(-8.4, 0.57, 6.0); vase.castShadow = true; group.add(vase);
  addFoliage(group, -8.4, 0.78, 6.0, 0.2, 7);
  // bar: fluted walnut front, Nero top, brass back-bar with lit shelves
  box(0.75, 0.92, 4.8, flutedMat(4.8), -13.6, 0.46, 4.6, group);
  box(0.8, 0.045, 4.86, nero, -13.6, 0.945, 4.6, group, 0.01);
  box(0.02, 0.03, 4.8, cove, -13.21, 0.05, 4.6).castShadow = false;
  box(0.4, 0.42, 0.34, steel, -13.65, 1.18, 3.4, group, 0.03); // espresso machine
  box(0.42, 0.03, 0.36, brass, -13.65, 1.4, 3.4);
  box(0.12, 0.02, 0.1, steel, -13.45, 1.07, 3.4);
  for (let i = 0; i < 4; i++) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.032, 0.085, 14), new THREE.MeshStandardMaterial({ color: '#f5f1ea', roughness: 0.25 }));
    m.position.set(-13.5, 1.01, 4.2 + i * 0.22); group.add(m);
  }
  const bottleMats = ['#7a4a1e', '#2f5a3a', '#d8c9a4', '#5a1f1f'].map((c) => new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.12, transmission: 0, clearcoat: 0.8, metalness: 0.1 }));
  for (const y of [1.5, 1.95]) {
    box(0.26, 0.025, 4.2, brass, -13.8, y, 4.6);
    box(0.02, 0.012, 4.1, glow, -13.9, y - 0.02, 4.6).castShadow = false;
    for (let i = 0; i < 15; i++) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.24 + (i % 3) * 0.03, 10), bottleMats[(i + (y > 1.6 ? 1 : 0)) % 4]);
      b.position.set(-13.8, y + 0.14, 2.75 + i * 0.265); group.add(b);
    }
  }
  box(0.7, 2.0, 0.7, walnutMat, -13.6, 1.0, 7.6, group, 0.02); // wine cabinet
  const wine = new THREE.Mesh(new THREE.PlaneGeometry(0.56, 1.7), new THREE.MeshStandardMaterial({ color: '#1a0e06', emissive: '#ff9a3c', emissiveIntensity: 0.16, roughness: 0.12 }));
  wine.position.set(-13.245, 1.05, 7.6); wine.rotation.y = Math.PI / 2; group.add(wine);
  for (let i = 0; i < 6; i++) box(0.012, 0.012, 0.56, brass, -13.24, 0.35 + i * 0.28, 7.6).castShadow = false;
  box(0.012, 1.7, 0.02, brass, -13.24, 1.05, 7.3);
  addPlant(group, -6.6, 8.5, 1.6);
  addPlant(group, -13.4, 1.9, 1.3);

  // ── server / archive room (glass-fronted showpiece)
  const rackMat = new THREE.MeshStandardMaterial({ map: TX.rackTexture(), emissive: '#ffffff', emissiveMap: TX.rackTexture(), emissiveIntensity: 0.6, roughness: 0.5, metalness: 0.4 });
  for (const z of [3.4, 4.6, 5.8, 7.0]) {
    const r = box(0.8, 2.1, 1.0, blackMetal, 13.6, 1.05, z);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 2.0), rackMat);
    face.position.set(13.19, 1.05, z); face.rotation.y = -Math.PI / 2;
    group.add(face);
    r.castShadow = true;
  }
  box(0.02, 0.03, 4.7, coolGlow, 13.18, 0.03, 5.2).castShadow = false;
  box(0.02, 0.03, 4.7, coolGlow, 13.18, 2.14, 5.2).castShadow = false;
  for (let i = 0; i < 6; i++) {
    const c = box(0.55, 1.3, 0.6, new THREE.MeshStandardMaterial({ color: '#2b2d31', roughness: 0.35, metalness: 0.7 }), 9.5 + i * 0.57, 0.65, 8.7);
    for (let k = 0; k < 3; k++) box(0.15, 0.02, 0.02, brass, 9.5 + i * 0.57, 0.3 + k * 0.4, 8.39);
    c.castShadow = true;
  }
  const srvTex = TX.labelTexture([{ text: 'SERVER · ARCHIVE', font: '700 56px Georgia, Arial', color: '#f3dc9c' }, { text: '서버 및 자료보관실', font: '500 40px "Noto Sans KR", Arial', color: '#d8ccb8' }], 512, 160, '#17181b');
  const srvSign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.44), new THREE.MeshBasicMaterial({ map: srvTex }));
  srvSign.position.set(7.9, 2.72, 3.5); srvSign.rotation.y = -Math.PI / 2;
  group.add(srvSign);

  // ── reception & lobby
  box(3.2, 1.05, 0.8, nero, 0, 0.525, 7.0, group, 0.02);
  box(3.3, 0.04, 0.9, walnutMat, 0, 1.07, 7.0);
  for (const z of [6.59, 7.41]) { box(3.2, 0.03, 0.012, brass, 0, 0.22, z); box(3.1, 0.03, 0.012, cove, 0, 0.03, z).castShadow = false; }
  const orchidPot = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.07, 0.16, 18), brass);
  orchidPot.position.set(1.2, 1.17, 7.0); group.add(orchidPot);
  addFoliage(group, 1.2, 1.3, 7.0, 0.22, 7);
  // visitor seating by the entrance
  for (const x of [4.35, 5.85]) armchair(group, x, 8.15, Math.PI, cognac, brass);
  const st = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.24, 0.035, 28), nero);
  st.position.set(5.1, 0.5, 8.2); st.castShadow = true; group.add(st);
  box(0.03, 0.48, 0.03, brass, 5.1, 0.24, 8.2);
  const stBase = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.02, 24), brass);
  stBase.position.set(5.1, 0.01, 8.2); group.add(stBase);
  for (const [x, z] of [[-2.6, 8.5], [2.6, 8.5], [4.9, 1.5]]) addPlant(group, x, z, 1.7);
  addPlant(group, -5.2, -8.3, 1.8); addPlant(group, 5.2, -8.3, 1.8);
  bookshelf(group, -5.35, 2.1, 3.0, walnutMat, Math.PI / 2, glow);
  // print station hidden in a walnut credenza
  box(0.8, 0.78, 0.8, walnutMat, 5.6, 0.39, -0.8, group, 0.02);
  box(0.82, 0.03, 0.82, nero, 5.6, 0.795, -0.8);
  box(0.5, 0.2, 0.42, new THREE.MeshStandardMaterial({ color: '#e9e6e0', roughness: 0.5 }), 5.6, 0.91, -0.8, group, 0.02);
  // stone-clad columns with brass reveals
  for (const [x, z] of [[-5, 0.4], [5.5, 2.5]]) {
    box(0.45, WALL_H, 0.45, creamStone, x, WALL_H / 2, z);
    for (const y of [0.08, WALL_H - 0.3]) box(0.47, 0.03, 0.47, brass, x, y, z);
  }

  // ── lights: low golden sun through the window wall + warm interior pools
  const hemi = new THREE.HemisphereLight('#f3ead9', '#6b5642', 0.6);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#ffe1b4', 2.7);
  sun.position.set(-11, 13, -22);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -17; sun.shadow.camera.right = 17;
  sun.shadow.camera.top = 14; sun.shadow.camera.bottom = -14;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 60;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  for (const [x, z, c, i] of [[0, -4, '#fff1dc', 7], [0, 3.5, '#ffeccc', 6], [-10, -5.5, '#fff1dc', 5], [10.5, -5.5, '#ffe9c8', 5.5], [-9.5, 5.5, '#ffe2b8', 5.5], [11, 5.5, '#cfe3ff', 4]] as [number, number, string, number][]) {
    const p = new THREE.PointLight(c, i, 9, 1.6);
    p.position.set(x, 2.6, z);
    scene.add(p);
  }

  return { group, monitors, meetingDisplay: md, nameplates, chairs, sun };
}

// ───────────────────────────── furniture helpers
function officeChair(fabric: THREE.Material, dark: THREE.Material, steel: THREE.Material, noArms = false, exec = false) {
  const g = new THREE.Group();
  const seatH = exec ? 0.5 : 0.47;
  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.09, 0.48, 3, 0.035), fabric);
  seat.position.set(0, seatH - 0.045, 0.02);
  g.add(seat);
  const back = new THREE.Mesh(new RoundedBoxGeometry(0.48, exec ? 0.62 : 0.55, 0.07, 3, 0.03), fabric);
  back.position.set(0, seatH + (exec ? 0.36 : 0.32), -0.24);
  back.rotation.x = -0.12;
  g.add(back);
  const shell = new THREE.Mesh(new RoundedBoxGeometry(0.5, exec ? 0.64 : 0.57, 0.02, 2, 0.01), steel);
  shell.position.set(0, seatH + (exec ? 0.36 : 0.32), -0.285);
  shell.rotation.x = -0.12;
  g.add(shell);
  if (exec) {
    const head = new THREE.Mesh(new RoundedBoxGeometry(0.34, 0.2, 0.08, 3, 0.035), fabric);
    head.position.set(0, seatH + 0.8, -0.3); head.rotation.x = -0.12;
    g.add(head);
  }
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, seatH - 0.12, 10), steel);
  post.position.y = (seatH - 0.12) / 2 + 0.06;
  g.add(post);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.03, 0.32), steel);
    leg.position.set(Math.sin(a) * 0.16, 0.07, Math.cos(a) * 0.16);
    leg.rotation.y = a;
    g.add(leg);
    const wheel = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), dark);
    wheel.position.set(Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3);
    g.add(wheel);
  }
  if (!noArms) {
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.03, 0.26, 2, 0.01), fabric);
      arm.position.set(s * 0.27, seatH + 0.2, 0.0);
      g.add(arm);
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.2, 0.03), steel);
      st.position.set(s * 0.27, seatH + 0.1, -0.06);
      g.add(st);
    }
  }
  g.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

function sofa(parent: THREE.Object3D, x: number, z: number, len: number, rotY: number, mat: THREE.Material, legs?: THREE.Material, cushion?: THREE.Material) {
  const g = new THREE.Group();
  g.position.set(x, 0, z); g.rotation.y = rotY;
  const add = (w: number, h: number, d: number, px: number, py: number, pz: number, r = 0.06, m: THREE.Material = mat) => {
    const o = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), m);
    o.position.set(px, py, pz); o.castShadow = true; o.receiveShadow = true; g.add(o);
    return o;
  };
  add(len, 0.22, 0.9, 0, 0.2, 0);
  const n = Math.max(2, Math.round(len / 0.9));
  for (let i = 0; i < n; i++) add(len / n - 0.03, 0.14, 0.72, -len / 2 + (i + 0.5) * (len / n), 0.38, 0.06, 0.06);
  add(len, 0.5, 0.2, 0, 0.55, -0.36, 0.08);
  for (const s of [-1, 1]) add(0.18, 0.55, 0.9, s * (len / 2 + 0.05), 0.3, 0, 0.07);
  if (legs) for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const l = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.014, 0.09, 10), legs);
    l.position.set(sx * (len / 2 - 0.05), 0.045, sz * 0.36); g.add(l);
  }
  if (cushion) for (const s of [-1, 1]) add(0.4, 0.36, 0.12, s * (len / 2 - 0.2), 0.62, -0.2, 0.05, cushion).rotation.set(-0.3, s * 0.25, 0);
  parent.add(g);
}

function armchair(parent: THREE.Object3D, x: number, z: number, rotY: number, mat: THREE.Material, legs: THREE.Material) {
  const g = new THREE.Group();
  g.position.set(x, 0, z); g.rotation.y = rotY;
  const add = (w: number, h: number, d: number, px: number, py: number, pz: number, r: number) => {
    const o = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), mat);
    o.position.set(px, py, pz); o.castShadow = true; o.receiveShadow = true; g.add(o);
    return o;
  };
  add(0.74, 0.2, 0.74, 0, 0.3, 0, 0.07);
  add(0.6, 0.12, 0.6, 0, 0.44, 0.04, 0.05);
  add(0.74, 0.5, 0.16, 0, 0.6, -0.3, 0.07).rotation.x = -0.14;
  for (const s of [-1, 1]) add(0.13, 0.36, 0.7, s * 0.34, 0.46, 0, 0.06);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const l = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.012, 0.2, 10), legs);
    l.position.set(sx * 0.3, 0.1, sz * 0.3); g.add(l);
  }
  parent.add(g);
}

function bookshelf(parent: THREE.Object3D, x: number, z: number, len: number, mat: THREE.Material, rotY = 0, light?: THREE.Material) {
  const g = new THREE.Group();
  g.position.set(x, 0, z); g.rotation.y = rotY;
  const H = 2.2;
  const bx = (w: number, h: number, d: number, px: number, py: number, pz: number, m: THREE.Material, cast = true) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(px, py, pz); o.castShadow = cast; o.receiveShadow = true; g.add(o);
  };
  bx(len, H, 0.03, 0, H / 2, -0.17, mat);
  for (let i = 0; i <= 5; i++) {
    bx(len, 0.03, 0.36, 0, i * (H / 5) + 0.015, 0, mat);
    if (light && i > 0) bx(len - 0.1, 0.01, 0.015, 0, i * (H / 5) - 0.006, -0.14, light, false);
  }
  for (const s of [-1, 1]) bx(0.03, H, 0.36, s * len / 2, H / 2, 0, mat);
  // books (instanced) — leather-bound tones, with gaps for objets
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const bm = new THREE.MeshStandardMaterial({ roughness: 0.65 });
  const count = Math.floor(len * 5 * 18);
  const inst = new THREE.InstancedMesh(geo, bm, count);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  const palette = ['#5b1f1f', '#1f2f4d', '#243d33', '#6b4a2a', '#2a2b2f', '#efe8dc', '#a8833e', '#3b2a44', '#d8ccb8', '#7a2f2a'];
  let k = 0, seed = 3;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  const brassObj = new THREE.MeshStandardMaterial({ color: '#c8a35a', roughness: 0.28, metalness: 1 });
  for (let sh = 0; sh < 5 && k < count; sh++) {
    let px = -len / 2 + 0.05;
    while (px < len / 2 - 0.08 && k < count) {
      const q = r();
      if (q < 0.1) { px += 0.22; continue; }
      if (q < 0.14 && px < len / 2 - 0.4) { // an objet on the shelf
        const o = new THREE.Mesh(q < 0.12 ? new THREE.SphereGeometry(0.07, 14, 10) : new THREE.CylinderGeometry(0.035, 0.06, 0.2, 14), brassObj);
        o.position.set(px + 0.14, sh * (H / 5) + (q < 0.12 ? 0.1 : 0.13), 0.02); o.castShadow = true; g.add(o);
        px += 0.3; continue;
      }
      const w = 0.025 + r() * 0.03, h = 0.22 + r() * 0.12, d = 0.18 + r() * 0.08;
      m4.makeScale(w, h, d).setPosition(px + w / 2, sh * (H / 5) + 0.03 + h / 2, 0.0);
      inst.setMatrixAt(k, m4);
      inst.setColorAt(k, col.set(palette[Math.floor(r() * palette.length)]));
      k++; px += w + 0.003;
    }
  }
  inst.count = k;
  inst.castShadow = true;
  g.add(inst);
  parent.add(g);
}

function addFoliage(parent: THREE.Object3D, x: number, y: number, z: number, size: number, n: number) {
  const leaf = new THREE.MeshStandardMaterial({ color: '#3f6b35', roughness: 0.7, side: THREE.DoubleSide });
  for (let i = 0; i < n; i++) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(size * 0.5, 7, 5), leaf);
    const a = (i / n) * Math.PI * 2;
    m.position.set(x + Math.cos(a) * size * 0.35, y + (i % 3) * size * 0.3, z + Math.sin(a) * size * 0.35);
    m.scale.set(1, 0.5, 0.35);
    m.rotation.set(Math.random(), a, Math.random() * 0.6);
    m.castShadow = true;
    parent.add(m);
  }
}

function addPlant(parent: THREE.Object3D, x: number, z: number, h: number) {
  const g = new THREE.Group();
  g.position.set(x, 0, z);
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.17, 0.56, 28), new THREE.MeshStandardMaterial({ color: '#1c1c1e', roughness: 0.45, metalness: 0.2 }));
  pot.position.y = 0.28; pot.castShadow = true; pot.receiveShadow = true;
  g.add(pot);
  const rim = new THREE.Mesh(new THREE.TorusGeometry(0.24, 0.012, 6, 32), new THREE.MeshStandardMaterial({ color: '#c8a35a', roughness: 0.28, metalness: 1 }));
  rim.rotation.x = Math.PI / 2; rim.position.y = 0.56; g.add(rim);
  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), new THREE.MeshStandardMaterial({ color: '#3b2a1e' }));
  soil.rotation.x = -Math.PI / 2; soil.position.y = 0.54; g.add(soil);
  const leafMats = ['#2f5d2a', '#3b6b33', '#274f27'].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, side: THREE.DoubleSide }));
  const leafGeo = new THREE.PlaneGeometry(0.18, 0.56, 1, 4);
  const pos = leafGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) { const yy = pos.getY(i); pos.setZ(i, (yy + 0.28) * (yy + 0.28) * 0.5); const xx = pos.getX(i); pos.setX(i, xx * (1 - Math.abs(yy) * 1.2)); }
  leafGeo.computeVertexNormals();
  let s = Math.floor((x + 20) * 100 + z * 7);
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const stems = Math.round(18 + h * 8);
  for (let i = 0; i < stems; i++) {
    const leaf = new THREE.Mesh(leafGeo, leafMats[i % 3]);
    const a = rnd() * Math.PI * 2;
    const hh = 0.56 + rnd() * (h - 0.6);
    leaf.position.set(Math.cos(a) * 0.08, hh, Math.sin(a) * 0.08);
    leaf.rotation.set(-0.5 - rnd() * 0.6, a, 0, 'YXZ');
    leaf.scale.setScalar(0.8 + rnd() * 0.7);
    leaf.castShadow = true;
    g.add(leaf);
  }
  parent.add(g);
}

// ───────────────────────────── live screen drawing
/** Brass desk nameplate: display name over the job title. */
function nameplateTexture(id: AgentId) {
  const name = AGENTS[id].name;
  const px = name.length <= 6 ? 54 : name.length <= 9 ? 44 : 36;
  return TX.labelTexture([
    { text: name, font: `700 ${px}px Georgia, "Noto Sans KR", Arial`, color: '#f3dc9c' },
    { text: AGENTS[id].titleKo, font: '500 40px "Noto Sans KR", Arial', color: '#d8ccb8' },
  ], 512, 160, '#17181b');
}

/** Re-letter every desk nameplate with the current display names. */
export function refreshNameplates(office: OfficeBuild) {
  for (const id of AGENT_IDS) {
    const m = office.nameplates[id];
    if (!m) continue;
    m.map?.dispose();
    m.map = nameplateTexture(id);
    m.needsUpdate = true;
  }
}

export function drawMonitor(s: ScreenSurface, agent: AgentId, state: { status: string; task: string; tool: string | null; mode: string; lines: string[] }) {
  const { ctx: g, canvas } = s;
  const W = canvas.width, H = canvas.height;
  const accent = AGENTS[agent].appearance.accent;
  g.fillStyle = '#0b1220'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#111c33'; g.fillRect(0, 0, W, 40);
  g.fillStyle = accent; g.fillRect(0, 0, 8, 40);
  g.fillStyle = '#e2e8f0'; g.font = '700 22px "Noto Sans KR", Arial'; g.fillText(`${AGENTS[agent].name} · ${AGENTS[agent].titleEn}`, 18, 27, W - 110);
  g.fillStyle = state.mode === 'live' ? '#22c55e' : state.mode === 'demo' ? '#f59e0b' : '#a78bfa';
  g.font = '700 16px Arial'; g.textAlign = 'right'; g.fillText(state.mode.toUpperCase(), W - 14, 26); g.textAlign = 'left';
  g.fillStyle = '#94a3b8'; g.font = '500 18px "Noto Sans KR", Arial'; g.fillText(state.status, 18, 72);
  g.fillStyle = '#f8fafc'; g.font = '600 22px "Noto Sans KR", Arial';
  wrap(g, withAgentNames(state.task) || '대기 중', 18, 104, W - 36, 28, 2);
  if (state.tool) { g.fillStyle = accent; g.font = '600 18px "Noto Sans KR", Arial'; g.fillText(`🔧 ${state.tool}`, 18, 172); }
  g.fillStyle = '#64748b'; g.font = '15px monospace';
  state.lines.slice(-6).forEach((l, i) => g.fillText(withAgentNames(l).slice(0, 64), 18, 210 + i * 22));
  s.texture.needsUpdate = true;
}

export function drawMeetingDisplay(s: ScreenSurface, state: { title: string; agenda: string; lines: { agent: string; text: string }[]; mode: string; decisions?: string[] }) {
  const { ctx: g, canvas } = s;
  const W = canvas.width, H = canvas.height;
  const grd = g.createLinearGradient(0, 0, W, H);
  grd.addColorStop(0, '#0b1220'); grd.addColorStop(1, '#13233f');
  g.fillStyle = grd; g.fillRect(0, 0, W, H);
  g.fillStyle = '#38bdf8'; g.font = '700 30px Arial'; g.fillText('AI DIGITAL OFFICE · MEETING', 40, 56);
  g.fillStyle = state.mode === 'live' ? '#22c55e' : state.mode === 'demo' ? '#f59e0b' : '#a78bfa';
  g.textAlign = 'right'; g.fillText(state.mode === 'live' ? 'LIVE' : state.mode === 'demo' ? 'DEMO (모의)' : 'REPLAY', W - 40, 56); g.textAlign = 'left';
  g.fillStyle = '#f8fafc'; g.font = '700 44px "Noto Sans KR", Arial';
  wrap(g, withAgentNames(state.agenda || state.title), 40, 130, W - 80, 52, 2);
  let y = 250;
  g.font = '500 30px "Noto Sans KR", Arial';
  for (const l of state.lines.slice(-6)) {
    const who = agentLabel(l.agent);
    g.fillStyle = '#7dd3fc'; g.fillText(who, 40, y, 300);
    const tx = Math.max(190, 40 + Math.min(300, g.measureText(who).width) + 26); // long names push the sentence right
    g.fillStyle = '#e2e8f0';
    y = wrap(g, withAgentNames(l.text), tx, y, W - tx - 40, 36, 2) + 44;
    if (y > H - 30) break;
  }
  if (state.decisions?.length) {
    g.fillStyle = '#22c55e'; g.font = '700 30px "Noto Sans KR", Arial';
    g.fillText('합의: ' + state.decisions.join(' · ').slice(0, 60), 40, H - 40);
  }
  s.texture.needsUpdate = true;
}

function wrap(g: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, lh: number, maxLines: number) {
  let line = '';
  let n = 0;
  for (const ch of text) {
    const test = line + ch;
    if (g.measureText(test).width > maxW && line) {
      g.fillText(line, x, y); y += lh; line = ch; n++;
      if (n >= maxLines) { return y; }
    } else line = test;
  }
  if (line) g.fillText(n >= maxLines - 1 && line.length > 0 ? line : line, x, y);
  return y;
}
