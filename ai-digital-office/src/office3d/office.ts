import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { AgentId } from '../../shared/types';
import { AGENTS } from '../../shared/agents';
import { CEO_SEAT, DESKS, FLOOR, MEETING_SEATS, WALLS, WALL_H, deskSeat } from './layout';
import * as TX from './textures';

/**
 * Builds the realistic modern office: architecture, PBR materials, furniture,
 * glass meeting room / CEO office, lounge, server room, lighting.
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

  // ── materials
  const wood = TX.woodFloor([10, 7]);
  const floorMat = new THREE.MeshStandardMaterial({ map: wood.map, roughnessMap: wood.rough, roughness: 0.55, metalness: 0 });
  const carpetMeeting = new THREE.MeshStandardMaterial({ map: TX.carpet('#4a5160', [6, 5]), roughness: 0.95 });
  const carpetCeo = new THREE.MeshStandardMaterial({ map: TX.carpet('#5b5348', [6, 5]), roughness: 0.95 });
  const tileMat = new THREE.MeshStandardMaterial({ map: TX.tiles([6, 6]), roughness: 0.6 });
  const wallMat = new THREE.MeshStandardMaterial({ color: '#eceae5', roughness: 0.9 });
  const accentWall = new THREE.MeshStandardMaterial({ color: '#33475b', roughness: 0.85 });
  const glassMat = new THREE.MeshPhysicalMaterial({ color: '#dfeff5', transparent: true, opacity: 0.16, roughness: 0.04, metalness: 0.0, envMapIntensity: 1.6, depthWrite: false, side: THREE.DoubleSide });
  const frameMat = new THREE.MeshStandardMaterial({ color: '#2b2e33', roughness: 0.35, metalness: 0.85 });
  const whiteLam = new THREE.MeshStandardMaterial({ color: '#f1efea', roughness: 0.45 });
  const oak = new THREE.MeshStandardMaterial({ map: wood.map, roughness: 0.45 });
  const walnutMat = new THREE.MeshStandardMaterial({ map: TX.walnut(), roughness: 0.35, metalness: 0.0 });
  const steel = new THREE.MeshStandardMaterial({ color: '#b8bcc2', roughness: 0.28, metalness: 0.9 });
  const blackMetal = new THREE.MeshStandardMaterial({ color: '#1d1f23', roughness: 0.4, metalness: 0.7 });
  const chairFabric = new THREE.MeshStandardMaterial({ map: TX.fabricNoise('#2d3238'), roughness: 0.92 });
  const leather = new THREE.MeshPhysicalMaterial({ color: '#2a1e17', roughness: 0.45, clearcoat: 0.35, clearcoatRoughness: 0.4 });
  const sofaFabric = new THREE.MeshStandardMaterial({ map: TX.fabricNoise('#8b8578'), roughness: 0.95 });
  const sofaFabric2 = new THREE.MeshStandardMaterial({ map: TX.fabricNoise('#3f5a6e'), roughness: 0.95 });

  // ── floor zones
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(FLOOR.maxX - FLOOR.minX, FLOOR.maxZ - FLOOR.minZ), floorMat);
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  group.add(floor);
  const zone = (mat: THREE.Material, x0: number, z0: number, x1: number, z1: number) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(x1 - x0, z1 - z0), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set((x0 + x1) / 2, 0.004, (z0 + z1) / 2);
    m.receiveShadow = true;
    group.add(m);
  };
  zone(carpetMeeting, -14, -9, -6, -2);
  zone(carpetCeo, 6, -9, 14, -2);
  zone(tileMat, 8, 2.5, 14, 9);
  // lounge rug
  zone(new THREE.MeshStandardMaterial({ map: TX.carpet('#c9bfae', [3, 2]), roughness: 1 }), -11.2, 4.4, -7.6, 7.2);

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
      box(len, WALL_H, 0.16, wallMat, 0, WALL_H / 2, 0, seg);
      box(len, 0.1, 0.18, new THREE.MeshStandardMaterial({ color: '#cfcac2', roughness: 0.6 }), 0, 0.05, 0, seg);
    } else {
      const isWin = w.kind === 'window';
      const gl = new THREE.Mesh(new THREE.PlaneGeometry(len, WALL_H), glassMat);
      gl.position.y = WALL_H / 2;
      gl.renderOrder = 2;
      seg.add(gl);
      // mullions
      const step = isWin ? 1.75 : 1.5;
      for (let s = -len / 2; s <= len / 2 + 0.01; s += step) box(0.05, WALL_H, isWin ? 0.12 : 0.06, frameMat, s, WALL_H / 2, 0, seg);
      box(len, 0.06, 0.08, frameMat, 0, 0.03, 0, seg);
      box(len, 0.06, 0.08, frameMat, 0, WALL_H - 0.03, 0, seg);
      if (!isWin) {
        // frosted privacy band
        const band = new THREE.Mesh(new THREE.PlaneGeometry(len, 0.35), new THREE.MeshStandardMaterial({ color: '#ffffff', transparent: true, opacity: 0.45, roughness: 0.9, side: THREE.DoubleSide, depthWrite: false }));
        band.position.y = 1.25; band.position.z = 0.005; band.renderOrder = 3;
        seg.add(band);
      } else {
        box(len, 0.5, 0.25, new THREE.MeshStandardMaterial({ color: '#d9d6d0', roughness: 0.7 }), 0, 0.25, 0.12, seg); // sill
      }
    }
  }
  // accent wall behind reception (south, inner face)
  box(9.5, WALL_H, 0.05, accentWall, 0, WALL_H / 2, 8.9);
  const logo = new THREE.Mesh(new THREE.PlaneGeometry(6.2, 1.55), new THREE.MeshBasicMaterial({ map: TX.logoTexture(), transparent: true, color: '#ffffff' }));
  (logo.material as THREE.MeshBasicMaterial).color.set('#ffffff');
  logo.position.set(0, 2.1, 8.86);
  logo.rotation.y = Math.PI;
  group.add(logo);
  // logo panel backdrop
  const lp = box(6.6, 1.85, 0.04, new THREE.MeshStandardMaterial({ color: '#f5f3ee', roughness: 0.5 }), 0, 2.1, 8.87);
  lp.castShadow = false;

  // city view
  const sky = new THREE.Mesh(new THREE.PlaneGeometry(90, 22), new THREE.MeshBasicMaterial({ map: TX.skyline(), fog: false }));
  sky.position.set(0, 6, -40);
  group.add(sky);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(120, 40), new THREE.MeshStandardMaterial({ color: '#9aa39a', roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(0, -6, -30);
  group.add(ground);

  // ceiling lights (linear pendants)
  const lightMat = new THREE.MeshStandardMaterial({ color: '#ffffff', emissive: '#fff6e8', emissiveIntensity: 2.2 });
  const pend = (x: number, z: number, len: number, rotY = 0) => {
    const g = new THREE.Group();
    g.position.set(x, 2.75, z); g.rotation.y = rotY;
    box(len, 0.05, 0.12, blackMetal, 0, 0.03, 0, g);
    const strip = new THREE.Mesh(new THREE.BoxGeometry(len - 0.04, 0.01, 0.09), lightMat);
    strip.position.y = 0.0; g.add(strip);
    for (const s of [-1, 1]) box(0.008, 0.45, 0.008, blackMetal, s * len * 0.4, 0.25, 0, g);
    group.add(g);
  };
  for (const z of [-5.6, -2.6]) pend(0, z, 7.6);
  pend(-10, -5.5, 3.2); pend(10.6, -5.8, 2.4); pend(-9.4, 5.8, 2.4); pend(11, 5.8, 3, Math.PI / 2); pend(0, 5.0, 4);
  pend(0, 1.5, 6);

  // ── desks (bench) with partitions
  const chairs: Record<string, THREE.Object3D> = {};
  const monitors = {} as Record<AgentId, ScreenSurface>;
  for (const d of DESKS) {
    const g = new THREE.Group();
    g.position.set(d.cx, 0, d.cz);
    group.add(g);
    box(1.6, 0.03, 0.8, whiteLam, 0, 0.735, 0, g, 0.01);
    box(1.6, 0.015, 0.8, oak, 0, 0.752, 0, g).scale.set(0.995, 1, 0.99);
    for (const sx of [-0.76, 0.76]) {
      box(0.05, 0.72, 0.7, steel, sx, 0.36, 0, g);
    }
    // frosted partition between rows (only on row A side)
    if (d.facing === 1) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.42, 0.02), new THREE.MeshPhysicalMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, roughness: 0.6 }));
      p.position.set(0, 0.96, 0.4);
      g.add(p);
    }
    // monitor(s)
    const s = screen(640, 360);
    monitors[d.agent] = s;
    const mon = new THREE.Group();
    mon.position.set(0, 0.76, d.facing * 0.12);
    mon.rotation.y = d.facing === 1 ? Math.PI : 0;
    g.add(mon);
    box(0.22, 0.015, 0.16, blackMetal, 0, 0.008, 0, mon);
    box(0.04, 0.3, 0.03, blackMetal, 0, 0.16, -0.03, mon);
    box(0.62, 0.37, 0.025, blackMetal, 0, 0.42, 0, mon, 0.006);
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.595, 0.335), new THREE.MeshStandardMaterial({ map: s.texture, emissive: '#ffffff', emissiveMap: s.texture, emissiveIntensity: 0.9, roughness: 0.25 }));
    scr.position.set(0, 0.42, 0.0135);
    mon.add(scr);
    // second monitor (portrait for some)
    const m2 = new THREE.Group();
    m2.position.set(d.facing * -0.5, 0.76, d.facing * 0.14);
    m2.rotation.y = (d.facing === 1 ? Math.PI : 0) + d.facing * -0.35;
    g.add(m2);
    box(0.16, 0.012, 0.12, blackMetal, 0, 0.006, 0, m2);
    box(0.03, 0.26, 0.025, blackMetal, 0, 0.14, -0.02, m2);
    box(0.5, 0.31, 0.022, blackMetal, 0, 0.37, 0, m2, 0.005);
    const scr2 = new THREE.Mesh(new THREE.PlaneGeometry(0.475, 0.28), new THREE.MeshStandardMaterial({ color: '#0b1220', emissive: '#1e293b', emissiveIntensity: 0.6, roughness: 0.3 }));
    scr2.position.set(0, 0.37, 0.012);
    m2.add(scr2);
    // keyboard & mouse
    const kb = new THREE.Mesh(new RoundedBoxGeometry(0.44, 0.02, 0.14, 2, 0.006), new THREE.MeshStandardMaterial({ map: TX.keyboardTexture(), roughness: 0.6 }));
    kb.position.set(0, 0.77, -d.facing * 0.13);
    kb.rotation.y = d.facing === 1 ? Math.PI : 0;
    kb.castShadow = true;
    g.add(kb);
    box(0.06, 0.03, 0.1, blackMetal, d.facing * -0.33, 0.775, -d.facing * 0.13, g, 0.012);
    // personal items: mug, papers, plant, nameplate
    const mug = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.1, 18), new THREE.MeshStandardMaterial({ color: AGENTS[d.agent].appearance.accent, roughness: 0.3 }));
    mug.position.set(d.facing * 0.6, 0.81, -d.facing * 0.05); mug.castShadow = true; g.add(mug);
    const papers = box(0.21, 0.012, 0.297, new THREE.MeshStandardMaterial({ color: '#fbfbf8', roughness: 0.9 }), d.facing * 0.45, 0.766, -d.facing * 0.18, g);
    papers.rotation.y = 0.15;
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.05, 0.1, 16), new THREE.MeshStandardMaterial({ color: '#e7e1d6', roughness: 0.7 }));
    pot.position.set(d.facing * -0.7, 0.81, d.facing * 0.25); g.add(pot);
    addFoliage(g, d.facing * -0.7, 0.88, d.facing * 0.25, 0.12, 6);
    const nameTex = TX.labelTexture([
      { text: AGENTS[d.agent].name, font: '700 54px Arial', color: '#0f172a' },
      { text: AGENTS[d.agent].titleKo, font: '500 40px "Noto Sans KR", Arial', color: '#475569' },
    ], 512, 160);
    const np = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.09, 0.012), [blackMetal, blackMetal, blackMetal, blackMetal, new THREE.MeshStandardMaterial({ map: nameTex, roughness: 0.5 }), blackMetal]);
    np.position.set(d.facing * 0.2, 0.8, -d.facing * 0.37);
    np.rotation.y = d.facing === 1 ? 0 : Math.PI;
    np.rotation.x = -0.25 * 0;
    g.add(np);

    // chair
    const seat = deskSeat(d.agent);
    const ch = officeChair(chairFabric, blackMetal, steel);
    ch.position.set(seat.x, 0, seat.z);
    ch.rotation.y = seat.face;
    add(ch);
    chairs[`desk_${d.agent}`] = ch;
  }

  // ── meeting room
  const mt = new THREE.Group();
  mt.position.set(-10, 0, -5.5);
  group.add(mt);
  box(4.2, 0.05, 1.6, walnutMat, 0, 0.74, 0, mt, 0.02);
  box(0.12, 0.7, 0.9, blackMetal, -1.4, 0.36, 0, mt);
  box(0.12, 0.7, 0.9, blackMetal, 1.4, 0.36, 0, mt);
  for (let i = 0; i < 4; i++) box(0.24, 0.01, 0.17, new THREE.MeshStandardMaterial({ color: '#fafafa' }), -1.2 + i * 0.8, 0.77, (i % 2 ? 0.45 : -0.45), mt);
  MEETING_SEATS.forEach((s, i) => {
    const ch = officeChair(chairFabric, blackMetal, steel, true);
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
  const dscr = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 1.8), new THREE.MeshStandardMaterial({ map: md.texture, emissive: '#ffffff', emissiveMap: md.texture, emissiveIntensity: 1.0, roughness: 0.2 }));
  dscr.position.z = 0.032;
  disp.add(dscr);
  box(1.6, 0.6, 0.45, walnutMat, -13.6, 0.3, -2.9).castShadow = true; // credenza
  addPlant(group, -6.6, -8.4, 1.3);

  // ── CEO office
  const ceo = new THREE.Group();
  group.add(ceo);
  box(2.4, 0.06, 0.9, walnutMat, 11, 0.75, -6.45, ceo, 0.015);
  box(2.3, 0.7, 0.05, walnutMat, 11, 0.37, -6.05, ceo);
  for (const sx of [9.85, 12.15]) box(0.06, 0.72, 0.85, walnutMat, sx, 0.36, -6.45, ceo);
  const exec = officeChair(leather, blackMetal, steel, false, true);
  exec.position.set(CEO_SEAT.x, 0, CEO_SEAT.z); exec.rotation.y = CEO_SEAT.face;
  add(exec);
  chairs['ceo'] = exec;
  for (const x of [10.4, 11.6]) {
    const v = officeChair(leather, blackMetal, steel, true);
    v.position.set(x, 0, -4.6); v.rotation.y = Math.PI;
    add(v);
  }
  // CEO laptop + nameplate
  box(0.34, 0.015, 0.24, steel, 11, 0.79, -6.6, ceo, 0.004);
  const lid = box(0.34, 0.22, 0.012, steel, 11, 0.9, -6.72, ceo, 0.004);
  lid.rotation.x = -0.25;
  const ceoTex = TX.labelTexture([{ text: '대표이사', font: '700 64px "Noto Sans KR", Arial', color: '#0f172a' }, { text: 'CEO', font: '500 40px Arial', color: '#a16207' }], 512, 160);
  const cnp = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.1, 0.014), [blackMetal, blackMetal, blackMetal, blackMetal, new THREE.MeshStandardMaterial({ map: ceoTex }), blackMetal]);
  cnp.position.set(11, 0.83, -6.05);
  group.add(cnp);
  // bookshelf with books
  bookshelf(group, 11, -8.78, 4.0, walnutMat);
  // sofa
  sofa(group, 6.9, -7.4, 2.2, Math.PI / 2, leather);
  addPlant(group, 13.4, -2.6, 1.4);
  addPlant(group, 6.6, -8.6, 1.1);

  // ── lounge
  sofa(group, -9.0, 7.95, 3.4, Math.PI, sofaFabric);
  sofa(group, -6.55, 5.9, 2.8, -Math.PI / 2, sofaFabric2);
  box(1.6, 0.04, 1.0, walnutMat, -8.8, 0.42, 5.9, group, 0.01);
  for (const [x, z] of [[-9.5, 5.5], [-8.1, 5.5], [-9.5, 6.3], [-8.1, 6.3]]) box(0.04, 0.4, 0.04, blackMetal, x, 0.2, z);
  // counter + coffee machine + fridge
  box(0.75, 0.92, 4.8, whiteLam, -13.6, 0.46, 4.6, group, 0.01);
  box(0.78, 0.04, 4.84, new THREE.MeshStandardMaterial({ color: '#d4d1cc', roughness: 0.25 }), -13.6, 0.94, 4.6);
  box(0.4, 0.45, 0.35, blackMetal, -13.65, 1.18, 3.4, group, 0.03);
  box(0.12, 0.02, 0.1, steel, -13.45, 1.07, 3.4);
  box(0.7, 1.9, 0.7, steel, -13.6, 0.95, 7.6, group, 0.02);
  for (let i = 0; i < 3; i++) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.035, 0.1, 14), new THREE.MeshStandardMaterial({ color: ['#e2e8f0', '#fbbf24', '#38bdf8'][i] }));
    m.position.set(-13.5, 1.01, 4.2 + i * 0.25); group.add(m);
  }
  // wall wood slats behind the lounge
  for (let i = 0; i < 26; i++) box(0.06, 2.6, 0.04, oak, -11.9 + i * 0.22, 1.5, 8.88);
  addPlant(group, -6.6, 8.5, 1.5);
  addPlant(group, -13.4, 1.9, 1.2);

  // ── server / archive room
  const rackMat = new THREE.MeshStandardMaterial({ map: TX.rackTexture(), emissive: '#ffffff', emissiveMap: TX.rackTexture(), emissiveIntensity: 0.5, roughness: 0.5, metalness: 0.4 });
  for (const z of [3.4, 4.6, 5.8, 7.0]) {
    const r = box(0.8, 2.1, 1.0, blackMetal, 13.6, 1.05, z);
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 2.0), rackMat);
    face.position.set(13.19, 1.05, z); face.rotation.y = -Math.PI / 2;
    group.add(face);
    r.castShadow = true;
  }
  for (let i = 0; i < 6; i++) {
    const c = box(0.55, 1.3, 0.6, new THREE.MeshStandardMaterial({ color: '#9aa3ad', roughness: 0.4, metalness: 0.6 }), 9.5 + i * 0.57, 0.65, 8.7);
    for (let k = 0; k < 3; k++) box(0.15, 0.02, 0.02, steel, 9.5 + i * 0.57, 0.3 + k * 0.4, 8.39);
    c.castShadow = true;
  }
  const srvTex = TX.labelTexture([{ text: 'SERVER · ARCHIVE', font: '700 56px Arial', color: '#e2e8f0' }, { text: '서버 및 자료보관실', font: '500 40px "Noto Sans KR", Arial', color: '#94a3b8' }], 512, 160, '#1e293b');
  const srvSign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.44), new THREE.MeshBasicMaterial({ map: srvTex }));
  srvSign.position.set(7.9, 2.5, 3.6); srvSign.rotation.y = -Math.PI / 2;
  group.add(srvSign);

  // ── reception & open area extras
  box(3.2, 1.05, 0.8, whiteLam, 0, 0.525, 7.0, group, 0.02);
  box(3.3, 0.04, 0.9, walnutMat, 0, 1.07, 7.0);
  for (const [x, z] of [[-2.6, 8.5], [2.6, 8.5], [4.9, 1.5]]) addPlant(group, x, z, 1.6);
  addPlant(group, -5.2, -8.3, 1.7); addPlant(group, 5.2, -8.3, 1.7);
  bookshelf(group, -5.35, 2.1, 3.0, oak, Math.PI / 2);
  box(0.8, 1.0, 0.8, new THREE.MeshStandardMaterial({ color: '#e5e7eb', roughness: 0.5 }), 5.6, 0.5, -0.8, group, 0.02); // printer
  // columns
  for (const [x, z] of [[-5, 0.4], [5.5, 2.5]]) box(0.45, WALL_H, 0.45, wallMat, x, WALL_H / 2, z);

  // ── lights
  const hemi = new THREE.HemisphereLight('#e8f0fa', '#6e5d4b', 0.55);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight('#fff3df', 2.6);
  sun.position.set(-8, 16, -22);
  sun.target.position.set(0, 0, 0);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -17; sun.shadow.camera.right = 17;
  sun.shadow.camera.top = 14; sun.shadow.camera.bottom = -14;
  sun.shadow.camera.near = 1; sun.shadow.camera.far = 60;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.025;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  // interior fill lights (no shadows: cheap)
  for (const [x, z, c, i] of [[0, -4, '#fff4e5', 7], [0, 3, '#fff4e5', 5], [-10, -5.5, '#f1f5ff', 5], [10.5, -5.5, '#fff1db', 5], [-9.5, 5.5, '#ffe9cc', 5], [11, 5.5, '#dbeafe', 4]] as [number, number, string, number][]) {
    const p = new THREE.PointLight(c, i, 9, 1.6);
    p.position.set(x, 2.6, z);
    scene.add(p);
  }

  return { group, monitors, meetingDisplay: md, chairs, sun };
}

// ───────────────────────────── furniture helpers
function officeChair(fabric: THREE.Material, dark: THREE.Material, steel: THREE.Material, noArms = false, exec = false) {
  const g = new THREE.Group();
  const seatH = exec ? 0.5 : 0.47;
  const seat = new THREE.Mesh(new RoundedBoxGeometry(0.5, 0.08, 0.48, 3, 0.03), fabric);
  seat.position.set(0, seatH - 0.04, 0.02);
  g.add(seat);
  const back = new THREE.Mesh(new RoundedBoxGeometry(0.48, exec ? 0.75 : 0.55, 0.07, 3, 0.03), fabric);
  back.position.set(0, seatH + (exec ? 0.42 : 0.32), -0.24);
  back.rotation.x = -0.12;
  g.add(back);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, seatH - 0.12, 10), steel);
  post.position.y = (seatH - 0.12) / 2 + 0.06;
  g.add(post);
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2;
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.03, 0.32), dark);
    leg.position.set(Math.sin(a) * 0.16, 0.07, Math.cos(a) * 0.16);
    leg.rotation.y = a;
    g.add(leg);
    const wheel = new THREE.Mesh(new THREE.SphereGeometry(0.028, 8, 6), dark);
    wheel.position.set(Math.sin(a) * 0.3, 0.03, Math.cos(a) * 0.3);
    g.add(wheel);
  }
  if (!noArms) {
    for (const s of [-1, 1]) {
      const arm = new THREE.Mesh(new RoundedBoxGeometry(0.05, 0.03, 0.26, 2, 0.01), dark);
      arm.position.set(s * 0.27, seatH + 0.2, 0.0);
      g.add(arm);
      const st = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.2, 0.03), dark);
      st.position.set(s * 0.27, seatH + 0.1, -0.06);
      g.add(st);
    }
  }
  g.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; } });
  return g;
}

function sofa(parent: THREE.Object3D, x: number, z: number, len: number, rotY: number, mat: THREE.Material) {
  const g = new THREE.Group();
  g.position.set(x, 0, z); g.rotation.y = rotY;
  const add = (w: number, h: number, d: number, px: number, py: number, pz: number, r = 0.06) => {
    const m = new THREE.Mesh(new RoundedBoxGeometry(w, h, d, 4, r), mat);
    m.position.set(px, py, pz); m.castShadow = true; m.receiveShadow = true; g.add(m);
  };
  add(len, 0.22, 0.9, 0, 0.2, 0);
  const n = Math.max(2, Math.round(len / 0.9));
  for (let i = 0; i < n; i++) add(len / n - 0.03, 0.14, 0.72, -len / 2 + (i + 0.5) * (len / n), 0.38, 0.06, 0.06);
  add(len, 0.5, 0.2, 0, 0.55, -0.36, 0.08);
  for (const s of [-1, 1]) add(0.18, 0.55, 0.9, s * (len / 2 + 0.05), 0.3, 0, 0.07);
  parent.add(g);
}

function bookshelf(parent: THREE.Object3D, x: number, z: number, len: number, mat: THREE.Material, rotY = 0) {
  const g = new THREE.Group();
  g.position.set(x, 0, z); g.rotation.y = rotY;
  const H = 2.2;
  const bx = (w: number, h: number, d: number, px: number, py: number, pz: number, m: THREE.Material) => {
    const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(px, py, pz); o.castShadow = true; o.receiveShadow = true; g.add(o);
  };
  bx(len, H, 0.03, 0, H / 2, -0.17, mat);
  for (let i = 0; i <= 5; i++) bx(len, 0.03, 0.36, 0, i * (H / 5) + 0.015, 0, mat);
  for (const s of [-1, 1]) bx(0.03, H, 0.36, s * len / 2, H / 2, 0, mat);
  // books (instanced)
  const geo = new THREE.BoxGeometry(1, 1, 1);
  const bm = new THREE.MeshStandardMaterial({ roughness: 0.7 });
  const count = Math.floor(len * 5 * 18);
  const inst = new THREE.InstancedMesh(geo, bm, count);
  const m4 = new THREE.Matrix4(), col = new THREE.Color();
  const palette = ['#7f1d1d', '#1e3a8a', '#065f46', '#78350f', '#334155', '#f5f5f4', '#a16207', '#4c1d95', '#0f766e', '#9f1239'];
  let k = 0, seed = 3;
  const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
  for (let sh = 0; sh < 5 && k < count; sh++) {
    let px = -len / 2 + 0.05;
    while (px < len / 2 - 0.08 && k < count) {
      if (r() < 0.08) { px += 0.25; continue; }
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
  const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.24, 0.19, 0.5, 24), new THREE.MeshStandardMaterial({ color: '#d6d0c4', roughness: 0.55 }));
  pot.position.y = 0.25; pot.castShadow = true; pot.receiveShadow = true;
  g.add(pot);
  const soil = new THREE.Mesh(new THREE.CircleGeometry(0.22, 20), new THREE.MeshStandardMaterial({ color: '#3b2a1e' }));
  soil.rotation.x = -Math.PI / 2; soil.position.y = 0.48; g.add(soil);
  const leafMat = new THREE.MeshStandardMaterial({ color: '#2f5d2a', roughness: 0.6, side: THREE.DoubleSide });
  const leafGeo = new THREE.PlaneGeometry(0.16, 0.5, 1, 4);
  // bend leaf geometry
  const pos = leafGeo.attributes.position;
  for (let i = 0; i < pos.count; i++) { const yy = pos.getY(i); pos.setZ(i, (yy + 0.25) * (yy + 0.25) * 0.5); const xx = pos.getX(i); pos.setX(i, xx * (1 - Math.abs(yy) * 1.2)); }
  leafGeo.computeVertexNormals();
  let s = Math.floor((x + 20) * 100 + z * 7);
  const rnd = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  const stems = Math.round(14 + h * 6);
  for (let i = 0; i < stems; i++) {
    const leaf = new THREE.Mesh(leafGeo, leafMat);
    const a = rnd() * Math.PI * 2;
    const hh = 0.5 + rnd() * (h - 0.6);
    leaf.position.set(Math.cos(a) * 0.08, hh, Math.sin(a) * 0.08);
    leaf.rotation.set(-0.5 - rnd() * 0.6, a, 0, 'YXZ');
    leaf.scale.setScalar(0.8 + rnd() * 0.7);
    leaf.castShadow = true;
    g.add(leaf);
  }
  parent.add(g);
}

// ───────────────────────────── live screen drawing
export function drawMonitor(s: ScreenSurface, agent: AgentId, state: { status: string; task: string; tool: string | null; mode: string; lines: string[] }) {
  const { ctx: g, canvas } = s;
  const W = canvas.width, H = canvas.height;
  const accent = AGENTS[agent].appearance.accent;
  g.fillStyle = '#0b1220'; g.fillRect(0, 0, W, H);
  g.fillStyle = '#111c33'; g.fillRect(0, 0, W, 40);
  g.fillStyle = accent; g.fillRect(0, 0, 8, 40);
  g.fillStyle = '#e2e8f0'; g.font = '700 22px Arial'; g.fillText(`${agent} · ${AGENTS[agent].titleEn}`, 18, 27);
  g.fillStyle = state.mode === 'live' ? '#22c55e' : state.mode === 'demo' ? '#f59e0b' : '#a78bfa';
  g.font = '700 16px Arial'; g.textAlign = 'right'; g.fillText(state.mode.toUpperCase(), W - 14, 26); g.textAlign = 'left';
  g.fillStyle = '#94a3b8'; g.font = '500 18px "Noto Sans KR", Arial'; g.fillText(state.status, 18, 72);
  g.fillStyle = '#f8fafc'; g.font = '600 22px "Noto Sans KR", Arial';
  wrap(g, state.task || '대기 중', 18, 104, W - 36, 28, 2);
  if (state.tool) { g.fillStyle = accent; g.font = '600 18px "Noto Sans KR", Arial'; g.fillText(`🔧 ${state.tool}`, 18, 172); }
  g.fillStyle = '#64748b'; g.font = '15px monospace';
  state.lines.slice(-6).forEach((l, i) => g.fillText(l.slice(0, 64), 18, 210 + i * 22));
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
  wrap(g, state.agenda || state.title, 40, 130, W - 80, 52, 2);
  let y = 250;
  g.font = '500 30px "Noto Sans KR", Arial';
  for (const l of state.lines.slice(-6)) {
    g.fillStyle = '#7dd3fc'; g.fillText(l.agent, 40, y);
    g.fillStyle = '#e2e8f0';
    y = wrap(g, l.text, 190, y, W - 230, 36, 2) + 44;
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
