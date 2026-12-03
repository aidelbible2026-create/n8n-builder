import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { CSS2DObject, CSS2DRenderer } from 'three/examples/jsm/renderers/CSS2DRenderer.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import type { AgentId } from '../../shared/types';
import { AGENT_IDS, STATUS_LABEL_KO } from '../../shared/types';
import { AGENTS, CEO_PROFILE, withAgentNames } from '../../shared/agents';
import { buildOffice, refreshNameplates, type OfficeBuild } from './office';
import { NavGrid } from './nav';
import { Character } from './character';
import { CEO_SEAT, WALLS, WALL_H, deskSeat } from './layout';
import type { CameraMode } from '../state/store';
import type { AgentLive } from '../state/store';

/** anyone who can talk in the office: the six AI employees and the CEO (the user) */
export type Talker = AgentId | 'CEO';
interface Label { obj: CSS2DObject; el: HTMLDivElement; bubble: HTMLDivElement; to: HTMLDivElement; text: HTMLDivElement; left: number; shiftX: number; shiftY: number }
interface TalkLink { a: Talker; b: Talker; left: number; line: SVGLineElement; dot: SVGCircleElement; t: number }
const SVG_NS = 'http://www.w3.org/2000/svg';

export const STATUS_COLOR: Record<string, string> = {
  idle: '#64748b', working: '#38bdf8', moving: '#a3e635', collaborating: '#f59e0b', meeting: '#818cf8',
  reviewing: '#f472b6', awaiting_approval: '#facc15', done: '#22c55e', error: '#ef4444',
};

interface Shot { pos: THREE.Vector3; target: THREE.Vector3 }

const UP = new THREE.Vector3(0, 1, 0);
/** camera placements tried in turn for a tracking shot: [degrees round the person, distance factor] */
const SHOT_TRIES: [number, number][] = [[0, 1], [70, 1], [-70, 1], [140, 1], [-140, 1], [180, 1], [0, 0.6], [70, 0.6], [-70, 0.6], [180, 0.6], [0, 0.35]];

export class World {
  renderer: THREE.WebGLRenderer;
  labelRenderer: CSS2DRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  composer: EffectComposer;
  gtao: GTAOPass;
  office: OfficeBuild;
  nav = new NavGrid();
  chars = {} as Record<AgentId, Character>;
  /**
   * The human CEO (the user) — not an AI agent. Sits at the CEO desk whenever work needs them (instruction,
   * report, approval); otherwise the director may walk them around the office ("대표 산책", display only).
   */
  ceo!: Character;
  ceoRigKind: 'proxy' | 'glb' = 'proxy';
  labels = {} as Record<Talker, Label>;
  /** speech bubbles and the dotted "who is talking to whom" line can be switched off from the toolbar */
  bubblesOn = true;
  /** while the run is paused the bubbles stay on screen so the lecturer can read them out */
  holdBubbles = false;
  private links: TalkLink[] = [];
  /** every bubble that was shown, newest last (tests and debugging) */
  bubbleLog: { speaker: Talker; to: Talker | null; text: string; kind: 'work' | 'chat' }[] = [];
  private linkLayer!: SVGSVGElement;
  private clock = new THREE.Clock();
  private raf = 0;
  private camTween: { from: Shot; to: Shot; t: number; dur: number } | null = null;
  cameraMode: CameraMode = 'overview';
  /** simulation speed multiplier (DEMO/REPLAY playback speed; always 1 in LIVE) */
  timeScale = 1;
  follow: AgentId | null = null;
  onPick: (id: AgentId | null) => void = () => {};
  onTick: (dt: number) => void = () => {};
  private ray = new THREE.Raycaster();
  private quality: 'high' | 'low' = 'high';
  private fpsAcc = { n: 0, t: 0, fps: 60 };
  private cinematicT = 0;
  private cinematicFocus: AgentId | null = null;
  disposed = false;

  constructor(private host: HTMLElement) {
    const w = host.clientWidth, h = host.clientHeight;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 0.95;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    host.appendChild(this.renderer.domElement);

    this.labelRenderer = new CSS2DRenderer();
    this.labelRenderer.setSize(w, h);
    this.labelRenderer.domElement.className = 'label-layer';
    // dotted lines between two people who are talking — drawn under the name tags and bubbles
    this.linkLayer = document.createElementNS(SVG_NS, 'svg');
    this.linkLayer.setAttribute('class', 'talk-links');
    host.appendChild(this.linkLayer);
    host.appendChild(this.labelRenderer.domElement);

    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    this.scene.background = new THREE.Color('#e6d6c2');
    this.scene.fog = new THREE.Fog('#e6d6c2', 45, 120);

    this.camera = new THREE.PerspectiveCamera(42, w / h, 0.05, 200);
    this.camera.position.set(0, 21, 19);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.target.set(0, 0, 0);
    this.controls.enableDamping = true;
    this.controls.addEventListener('start', () => { this.userOrbit = true; }); // the viewer chose their own angle → stop re-framing
    this.controls.dampingFactor = 0.08;
    this.controls.maxPolarAngle = Math.PI * 0.49;
    this.controls.minDistance = 1.2;
    this.controls.maxDistance = 48;
    this.controls.screenSpacePanning = false;

    this.office = buildOffice(this.scene);

    // characters
    AGENT_IDS.forEach((id, i) => {
      const c = new Character(id, this.nav, i * 1.37 + 0.5);
      c.placeAt(deskSeat(id));
      this.scene.add(c.root);
      this.chars[id] = c;
      this.makeLabel(id);
    });
    this.ceo = new Character('CEO', this.nav, 9.1, CEO_PROFILE.appearance);
    this.ceo.placeAt(CEO_SEAT);
    this.ceo.statusRing.visible = false;
    this.scene.add(this.ceo.root);
    {
      const L = this.makeLabel('CEO');
      L.el.classList.add('ceo-label');
      L.el.innerHTML = `<div class="al-top"><b>${CEO_PROFILE.name}</b><span class="al-title">${CEO_PROFILE.titleKo}</span></div>`;
    }

    // post-processing
    const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 });
    this.composer = new EffectComposer(this.renderer, rt);
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    this.gtao = new GTAOPass(this.scene, this.camera, w, h);
    this.gtao.updateGtaoMaterial({ radius: 0.45, distanceExponent: 1.4, thickness: 1.2, scale: 1.1, samples: 12 });
    this.gtao.blendIntensity = 0.85;
    this.composer.addPass(this.gtao);
    this.composer.addPass(new OutputPass());

    this.renderer.domElement.addEventListener('pointerdown', this.onPointerDown);
    this.renderer.domElement.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('resize', this.resize);
    this.loop();
  }

  /**
   * Attempt to load realistic GLB models; returns which agents now use GLB.
   * Only the visible body is swapped: position, facing and activity are kept, so a character that is
   * already walking or sitting somewhere when its model arrives never jumps (no teleporting).
   */
  async loadRealisticModels() {
    const out = {} as Record<AgentId, 'proxy' | 'glb'>;
    // one at a time: decoding seven models at once would freeze slow machines for a long moment
    for (const id of AGENT_IDS) out[id] = (await this.chars[id].tryLoadRealisticModel()) ? 'glb' : 'proxy';
    if (await this.ceo.tryLoadRealisticModel()) this.ceoRigKind = 'glb';
    return out;
  }

  setQuality(q: 'high' | 'low') {
    this.quality = q;
    this.renderer.setPixelRatio(q === 'high' ? Math.min(window.devicePixelRatio, 2) : 1);
    this.renderer.shadowMap.enabled = true;
    this.office.sun.shadow.mapSize.set(q === 'high' ? 2048 : 1024, q === 'high' ? 2048 : 1024);
    this.office.sun.shadow.map?.dispose();
    (this.office.sun.shadow as any).map = null;
    this.resize();
  }

  private charOf(id: Talker) { return id === 'CEO' ? this.ceo : this.chars[id]; }
  private accentOf(id: Talker) { return id === 'CEO' ? '#eab308' : AGENTS[id].appearance.accent; }

  private makeLabel(id: Talker) {
    const el = document.createElement('div');
    el.className = 'agent-label';
    el.style.setProperty('--accent', this.accentOf(id));
    if (id !== 'CEO') el.addEventListener('pointerdown', (ev) => { ev.stopPropagation(); this.onPick(id); });
    const bubble = document.createElement('div');
    bubble.className = 'speech-bubble';
    bubble.style.setProperty('--accent', this.accentOf(id));
    const to = document.createElement('div');
    to.className = 'sb-to';
    const text = document.createElement('div');
    text.className = 'sb-text';
    bubble.append(to, text);
    const wrap = document.createElement('div');
    wrap.className = 'label-wrap';
    wrap.append(bubble, el);
    const obj = new CSS2DObject(wrap);
    obj.center.set(0.5, 1);
    this.charOf(id).root.add(obj);
    obj.position.set(0, 2.05, 0);
    return (this.labels[id] = { obj, el, bubble, to, text, left: 0, shiftX: 0, shiftY: 0 });
  }

  updateLabel(id: AgentId, a: AgentLive, selected: boolean, rigKind: string) {
    const L = this.labels[id];
    if (!L) return;
    const c = STATUS_COLOR[a.status] ?? '#64748b';
    const ag = AGENTS[id];
    const html = `<div class="al-top"><b>${escapeHtml(ag.name)}</b><span class="al-title">${ag.titleKo}</span><span class="al-status" style="background:${c}">${STATUS_LABEL_KO[a.status]}</span></div>`
      + (a.task ? `<div class="al-task">${escapeHtml(withAgentNames(a.task).slice(0, 60))}</div>` : '')
      + (a.tool ? `<div class="al-tool">🔧 ${escapeHtml(a.tool)}</div>` : '')
      + (selected && rigKind === 'proxy' ? `<div class="al-proxy">임시 3D 모델 (PROXY)</div>` : '');
    if (L.el.innerHTML !== html) L.el.innerHTML = html;
    L.el.classList.toggle('selected', selected);
    (this.chars[id].statusRing.material as THREE.MeshBasicMaterial).color.set(c);
    this.chars[id].selectionRing.visible = selected;
  }

  /** The CEO renamed someone: re-letter the desk nameplates (name tags are refreshed by updateLabel). */
  refreshNames() {
    refreshNameplates(this.office);
  }

  /**
   * Show a speech bubble over someone's head. With `to`, the bubble names the listener and a dotted line
   * joins the two for as long as the bubble is up. Display only: nothing here creates work.
   */
  say(id: Talker, text: string, seconds = 7, to: Talker | null = null, kind: 'work' | 'chat' = 'work') {
    const L = this.labels[id];
    if (!L) return;
    text = withAgentNames(text);
    this.charOf(id).talk(Math.min(seconds, 2 + text.length * 0.06));
    if (!this.bubblesOn) return;
    this.bubbleLog.push({ speaker: id, to, text, kind });
    if (this.bubbleLog.length > 400) this.bubbleLog.splice(0, 100);
    L.text.textContent = text.length > 140 ? text.slice(0, 140) + '…' : text;
    // the bubble says who is talking to whom, so it still reads when name tags overlap in the wide view
    const me = id === 'CEO' ? '대표' : AGENTS[id].name;
    L.to.textContent = (to ? `${me} → ${to === 'CEO' ? '대표님' : `${AGENTS[to].name}님`}께` : me) + (kind === 'chat' ? ' · 잡담' : '');
    L.bubble.dataset.to = to ?? '';
    // small talk on the 대표's walk is a fixed phrase, not work: it looks different from a work bubble
    L.bubble.classList.toggle('chat', kind === 'chat');
    L.bubble.title = kind === 'chat' ? '대표 산책 중의 인사말 — 화면 연출용 정형 문구입니다 (업무·AI 출력 아님)' : '';
    L.bubble.classList.remove('show');
    void L.bubble.offsetWidth; // restart the pop-in animation when one line follows another
    L.bubble.classList.add('show');
    L.left = seconds;
    this.links = this.links.filter((k) => { if (k.a !== id) return true; k.line.remove(); k.dot.remove(); return false; });
    if (to) {
      const line = document.createElementNS(SVG_NS, 'line');
      line.setAttribute('stroke', this.accentOf(id));
      const dot = document.createElementNS(SVG_NS, 'circle');
      dot.setAttribute('r', '4.5');
      dot.setAttribute('fill', this.accentOf(id));
      this.linkLayer.append(line, dot);
      this.links.push({ a: id, b: to, left: seconds, line, dot, t: 0 });
    }
  }

  setBubbles(on: boolean) {
    this.bubblesOn = on;
    if (!on) this.clearBubbles();
  }

  clearBubbles() {
    for (const L of Object.values(this.labels)) { L.bubble.classList.remove('show'); L.left = 0; }
    for (const k of this.links) { k.line.remove(); k.dot.remove(); }
    this.links = [];
  }

  /** which bubbles are on screen right now (tests and debugging) */
  bubbleState() {
    return (Object.keys(this.labels) as Talker[]).filter((id) => this.labels[id].left > 0)
      .map((id) => ({ speaker: id, to: this.labels[id].bubble.dataset.to || null, text: this.labels[id].text.textContent ?? '', kind: this.labels[id].bubble.classList.contains('chat') ? 'chat' : 'work' }));
  }

  private projected = new THREE.Vector3();
  /** screen position (px inside the host) of a point a little below someone's head; null when behind the camera */
  private screenOf(id: Talker) {
    const p = this.charOf(id).headWorldPosition(this.projected);
    p.y -= 0.12;
    p.project(this.camera);
    if (p.z > 1 || p.z < -1) return null;
    return { x: (p.x * 0.5 + 0.5) * this.host.clientWidth, y: (-p.y * 0.5 + 0.5) * this.host.clientHeight };
  }

  /** Runs after the labels were positioned: expire bubbles, keep them apart and on screen, redraw the talk lines. */
  private updateBubbles(real: number) {
    const dt = this.holdBubbles ? 0 : Math.min(2.5, real) * Math.max(1, Math.min(this.timeScale, 2));
    const shown: Label[] = [];
    for (const L of Object.values(this.labels)) {
      if (L.left <= 0) continue;
      L.left -= dt;
      if (L.left <= 0) { L.left = 0; L.bubble.classList.remove('show'); L.bubble.style.translate = ''; L.shiftX = L.shiftY = 0; continue; }
      shown.push(L);
    }
    if (shown.length) {
      const host = this.host.getBoundingClientRect();
      // panels that float over the office (run header, toolbars, concept card): a bubble must not hide behind them
      const obstacles = [...(this.host.parentElement?.querySelectorAll('.run-header, .lecture-bar, .camera-bar, .edu-card') ?? [])]
        .map((el) => el.getBoundingClientRect()).filter((b) => b.width > 0 && b.height > 0)
        .map((b) => ({ left: b.left, right: b.right, top: b.top, bottom: b.bottom, upper: (b.top + b.bottom) / 2 < (host.top + host.bottom) / 2 }));
      const rects = shown.map((L) => {
        const r = L.bubble.getBoundingClientRect();
        return { L, left: r.left - L.shiftX, right: r.right - L.shiftX, top: r.top - L.shiftY, bottom: r.bottom - L.shiftY, x: 0, y: 0 };
      }).filter((r) => r.right > r.left);
      type Box = { left: number; right: number; top: number; bottom: number };
      const hits = (r: (typeof rects)[number], o: Box, ox = 0, oy = 0) =>
        r.left + r.x < o.right + ox + 6 && r.right + r.x > o.left + ox - 6 && r.top + r.y < o.bottom + oy + 6 && r.bottom + r.y > o.top + oy - 6;
      // lowest bubble first; anything that would cover an already placed bubble moves up above it
      rects.sort((a, b) => b.bottom - a.bottom);
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i];
        // keep the whole bubble inside the office view (left / right edges)
        if (r.left < host.left + 6) r.x = host.left + 6 - r.left;
        else if (r.right > host.right - 6) r.x = host.right - 6 - r.right;
        for (let pass = 0; pass < 4; pass++) {
          let moved = false;
          for (let j = 0; j < i; j++) if (hits(r, rects[j], rects[j].x, rects[j].y)) { r.y = rects[j].top + rects[j].y - 8 - r.bottom; moved = true; }
          // panels in the upper half push the bubble down below them, panels in the lower half push it up
          for (const ob of obstacles) if (hits(r, ob)) { r.y = ob.upper ? ob.bottom + 8 - r.top : ob.top - 8 - r.bottom; moved = true; }
          // never out of the top or the bottom of the view (the speaker may be outside the picture)
          if (r.top + r.y < host.top + 4) { r.y = host.top + 4 - r.top; moved = true; }
          else if (r.bottom + r.y > host.bottom - 4) { r.y = host.bottom - 4 - r.bottom; moved = true; }
          if (!moved) break;
        }
        if (Math.abs(r.x - r.L.shiftX) > 0.5 || Math.abs(r.y - r.L.shiftY) > 0.5) {
          r.L.shiftX = r.x; r.L.shiftY = r.y;
          r.L.bubble.style.translate = r.x || r.y ? `${r.x.toFixed(1)}px ${r.y.toFixed(1)}px` : '';
          r.L.bubble.classList.toggle('shifted', Math.abs(r.x) > 12 || Math.abs(r.y) > 4);
        }
      }
    }
    if (!this.links.length) return;
    this.links = this.links.filter((k) => {
      k.left -= dt;
      k.t += Math.min(0.1, real);
      const a = k.left > 0 ? this.screenOf(k.a) : null;
      const b = a ? this.screenOf(k.b) : null;
      if (k.left <= 0) { k.line.remove(); k.dot.remove(); return false; }
      const vis = a && b ? 'visible' : 'hidden';
      k.line.setAttribute('visibility', vis);
      k.dot.setAttribute('visibility', vis);
      if (a && b) {
        k.line.setAttribute('x1', a.x.toFixed(1)); k.line.setAttribute('y1', a.y.toFixed(1));
        k.line.setAttribute('x2', b.x.toFixed(1)); k.line.setAttribute('y2', b.y.toFixed(1));
        const f = (k.t * 0.8) % 1; // a dot travels from the speaker to the listener
        k.dot.setAttribute('cx', (a.x + (b.x - a.x) * f).toFixed(1)); k.dot.setAttribute('cy', (a.y + (b.y - a.y) * f).toFixed(1));
      }
      return true;
    });
  }

  // ───────────────────────── cameras
  setCameraMode(mode: CameraMode, agent: AgentId | null = this.follow) {
    this.cameraMode = mode;
    this.ceo.root.visible = mode !== 'ceo_fp'; // first-person view: do not look out of our own head
    this.follow = agent;
    this.controls.enabled = true;
    this.controls.enablePan = mode === 'free' || mode === 'overview';
    this.controls.minDistance = mode === 'ceo_fp' ? 0.5 : 1.2;
    this.controls.maxDistance = mode === 'ceo_fp' ? 0.5 : 48;
    this.controls.rotateSpeed = mode === 'ceo_fp' ? -0.35 : 0.8;
    this.userOrbit = false; this.blockedT = 0; this.shotTry = 0;
    const shot = this.shotFor(mode, agent);
    if (shot) this.flyTo(shot);
  }

  private shotFor(mode: CameraMode, agent: AgentId | null): Shot | null {
    const v = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
    switch (mode) {
      case 'overview': return { pos: v(0, 21, 19), target: v(0, 0, -0.5) };
      case 'free': return { pos: v(-6, 7, 9), target: v(0, 0.8, -3) };
      case 'meeting': return { pos: v(-6.6, 2.6, -2.6), target: v(-10.6, 0.9, -5.8) };
      case 'ceo_office': return { pos: v(7.0, 2.6, -2.6), target: v(10.8, 0.9, -6.0) };
      case 'ceo_fp': return { pos: v(CEO_SEAT.x, 1.2, CEO_SEAT.z + 0.05), target: v(CEO_SEAT.x, 1.15, CEO_SEAT.z + 0.55) };
      case 'ceo_follow': return this.charShot(this.ceo, false);
      case 'follow':
      case 'closeup': {
        if (!agent) return null;
        return this.charShot(this.chars[agent], mode === 'closeup');
      }
      case 'cinematic': return { pos: v(-9, 6, 10), target: v(0, 0.8, -3) };
    }
  }

  /** who the camera is tracking right now (추적 / 클로즈업 → the chosen employee, 대표 추적 → the 대표) */
  private tracked(): Character | null {
    if (this.cameraMode === 'ceo_follow') return this.ceo;
    if ((this.cameraMode === 'follow' || this.cameraMode === 'closeup') && this.follow) return this.chars[this.follow];
    return null;
  }

  private charShot(c: Character, close: boolean): Shot {
    const head = c.headWorldPosition(new THREE.Vector3());
    const fwd = new THREE.Vector3(Math.sin(c.yaw), 0, Math.cos(c.yaw));
    if (close) {
      // 3/4 side view (a seated worker's front is blocked by the monitor)
      const right = new THREE.Vector3(Math.cos(c.yaw), 0, -Math.sin(c.yaw));
      return { pos: head.clone().add(right.multiplyScalar(1.05)).add(fwd.clone().multiplyScalar(0.6)).add(new THREE.Vector3(0, 0.12, 0)), target: head.clone().add(new THREE.Vector3(0, -0.15, 0)) };
    }
    // 대표 추적: a wider shot aimed above the head, so the person they talk to and both speech bubbles fit in the picture
    const boss = c === this.ceo;
    const target = head.clone().add(new THREE.Vector3(0, boss ? 0.35 : -0.4, 0));
    const off = fwd.clone().multiplyScalar(boss ? -4.6 : -3.2).add(new THREE.Vector3(boss ? 1.6 : 1.2, 0, 0));
    const up = boss ? 2.5 : 1.8;
    // from behind if possible; next to a wall the camera swings round (or comes closer) so it never looks at the back of a wall
    const at = (i: number) => { const [deg, k] = SHOT_TRIES[i]; return head.clone().add(off.clone().applyAxisAngle(UP, (deg * Math.PI) / 180).multiplyScalar(k)).add(new THREE.Vector3(0, up, 0)); };
    const order = [this.shotTry, ...SHOT_TRIES.map((_, i) => i).filter((i) => i !== this.shotTry)];
    for (const i of order) { const pos = at(i); if (!this.sightBlocked(pos, target)) { this.shotTry = i; return { pos, target }; } }
    return { pos: at(0), target };
  }

  /** Is there a wall between the camera and what it looks at? (glass partitions do not count; a camera high enough sees over a wall) */
  private sightBlocked(cam: THREE.Vector3, tgt: THREE.Vector3) {
    const dx = tgt.x - cam.x, dz = tgt.z - cam.z;
    for (const wall of WALLS) {
      if (wall.kind === 'glass') continue;
      const ex = wall.b[0] - wall.a[0], ez = wall.b[1] - wall.a[1];
      const den = dx * ez - dz * ex;
      if (Math.abs(den) < 1e-9) continue;
      const t = ((wall.a[0] - cam.x) * ez - (wall.a[1] - cam.z) * ex) / den; // along the line of sight
      const u = ((wall.a[0] - cam.x) * dz - (wall.a[1] - cam.z) * dx) / den; // along the wall
      if (t <= 0 || t >= 1 || u < 0 || u > 1) continue;
      if (cam.y + (tgt.y - cam.y) * t < WALL_H + 0.25) return true;
    }
    return false;
  }
  /** for tests: is the tracking camera looking at the back of a wall right now? */
  cameraBlocked() { return this.sightBlocked(this.camera.position, this.controls.target); }
  /** finish the camera move at once (screenshots on slow machines) */
  snapCamera() {
    const who = this.tracked();
    if (who) this.shotTry = 0;
    const to = who ? this.charShot(who, this.cameraMode === 'closeup') : this.camTween?.to;
    if (!to) return;
    this.camera.position.copy(to.pos); this.controls.target.copy(to.target); this.camTween = null; this.blockedT = 0;
  }
  private shotTry = 0;
  private blockedT = 0;
  private userOrbit = false;

  flyTo(to: Shot, dur = 1.4) {
    this.camTween = { from: { pos: this.camera.position.clone(), target: this.controls.target.clone() }, to, t: 0, dur };
  }

  /** Cinematic/auto camera: focus an agent because a meaningful event happened. */
  focusEvent(agent: AgentId, kind: 'meeting' | 'ceo' | 'agent') {
    if (this.cameraMode !== 'cinematic') return;
    this.cinematicT = 0;
    this.cinematicFocus = agent;
    if (kind === 'meeting') this.flyTo(this.shotFor('meeting', null)!, 1.8);
    else if (kind === 'ceo') this.flyTo(this.shotFor('ceo_office', null)!, 1.8);
    else this.flyTo(this.charShot(this.chars[agent], false), 1.8);
  }

  // ───────────────────────── picking
  private downAt = { x: 0, y: 0 };
  private onPointerDown = (e: PointerEvent) => { this.downAt = { x: e.clientX, y: e.clientY }; };
  private onPointerUp = (e: PointerEvent) => {
    if (Math.hypot(e.clientX - this.downAt.x, e.clientY - this.downAt.y) > 5) return; // drag, not click
    const r = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.ray.setFromCamera(ndc, this.camera);
    const objs: THREE.Object3D[] = [];
    for (const id of AGENT_IDS) objs.push(...this.chars[id].rig.pickables);
    const hit = this.ray.intersectObjects(objs, false)[0];
    const id = (hit?.object.userData.agentId as AgentId) ?? null;
    if (id) this.onPick(id);
  };

  positions() {
    const out = {} as Record<AgentId, { x: number; z: number; yaw: number; moving: boolean }>;
    for (const id of AGENT_IDS) { const c = this.chars[id]; out[id] = { x: c.pos.x, z: c.pos.z, yaw: c.yaw, moving: c.isMoving }; }
    return out;
  }

  /** where the 대표 avatar is (minimap, tests) */
  ceoPosition() {
    const c = this.ceo;
    return { x: c.pos.x, z: c.pos.z, yaw: c.yaw, moving: c.isMoving, seated: c.isSeated };
  }

  get fps() { return this.fpsAcc.fps; }

  resize = () => {
    const w = this.host.clientWidth, h = this.host.clientHeight;
    if (!w || !h) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    this.labelRenderer.setSize(w, h);
    this.composer.setSize(w, h);
    this.gtao.setSize(w, h);
  };

  private loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const real = this.clock.getDelta();
    this.fpsAcc.n++; this.fpsAcc.t += real;
    if (this.fpsAcc.t > 1) { this.fpsAcc.fps = Math.round(this.fpsAcc.n / this.fpsAcc.t); this.fpsAcc.n = 0; this.fpsAcc.t = 0; }
    // Simulation runs in fixed sub-steps so that slow GPUs (low FPS) do not slow
    // the office down; timeScale follows the DEMO/REPLAY playback speed.
    const dt = Math.min(0.1, real);
    // Catch up to 2.5 s of wall-clock per frame: the office stays in step with real work events
    // even below 1 FPS (software rendering); a longer gap (hidden tab) is not replayed.
    const simTotal = Math.min(2.5, real) * this.timeScale;
    const steps = Math.max(1, Math.ceil(simTotal / 0.04));
    const h = simTotal / steps;
    const list = [...AGENT_IDS.map((id) => this.chars[id]), this.ceo];
    for (let i = 0; i < steps; i++) {
      this.onTick(h);
      for (const c of list) c.update(h, list, this.camera);
    }
    for (const id of AGENT_IDS) {
      const L = this.labels[id];
      // far away → compact name tag (avoids overlapping labels in the overview)
      const far = this.camera.position.distanceTo(this.chars[id].pos) > 11 && !L.el.classList.contains('selected');
      if (far !== L.el.classList.contains('compact')) L.el.classList.toggle('compact', far);
    }

    // camera
    if (this.camTween) {
      const tw = this.camTween;
      tw.t += dt / tw.dur;
      const k = tw.t >= 1 ? 1 : 1 - Math.pow(1 - tw.t, 3);
      const who = this.tracked();
      if (who) tw.to = this.charShot(who, this.cameraMode === 'closeup');
      this.camera.position.lerpVectors(tw.from.pos, tw.to.pos, k);
      this.controls.target.lerpVectors(tw.from.target, tw.to.target, k);
      if (tw.t >= 1) this.camTween = null;
    } else if (this.tracked()) {
      // keep the orbit offset chosen by the user, but track the person
      const c = this.tracked()!;
      const head = c.headWorldPosition(new THREE.Vector3());
      const tgt = head.add(new THREE.Vector3(0, c === this.ceo ? 0.35 : this.cameraMode === 'closeup' ? -0.08 : -0.4, 0));
      const delta = tgt.clone().sub(this.controls.target);
      this.controls.target.add(delta.multiplyScalar(Math.min(1, dt * 6)));
      this.camera.position.add(delta);
      // the person walked next to a wall and the camera ended up behind it → re-frame (unless the viewer set the angle by hand)
      this.blockedT = !this.userOrbit && this.cameraMode !== 'closeup' && this.sightBlocked(this.camera.position, this.controls.target) ? this.blockedT + dt : 0;
      if (this.blockedT > 0.7) { this.blockedT = 0; this.shotTry = 0; this.flyTo(this.charShot(c, false), 1.3); }
    } else if (this.cameraMode === 'cinematic') {
      this.cinematicT += dt;
      if (this.cinematicFocus && this.cinematicT < 12) {
        // slow orbit around the focused agent
        const c = this.chars[this.cinematicFocus];
        const p = c.headWorldPosition(new THREE.Vector3());
        const ang = this.cinematicT * 0.12;
        const off = this.camera.position.clone().sub(this.controls.target);
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.12);
        this.controls.target.lerp(p.add(new THREE.Vector3(0, -0.4, 0)), Math.min(1, dt * 2));
        this.camera.position.copy(this.controls.target).add(off);
        void ang;
      } else {
        const off = this.camera.position.clone().sub(this.controls.target);
        off.applyAxisAngle(new THREE.Vector3(0, 1, 0), dt * 0.04);
        this.camera.position.copy(this.controls.target).add(off);
      }
    }
    this.controls.update();
    if (this.quality === 'high') this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
    this.labelRenderer.render(this.scene, this.camera);
    this.updateBubbles(real);
  };

  /** Test/debug helper: advance the simulation without rendering (used by the navigation soak test). */
  simulate(seconds: number, h = 0.04, onStep?: () => void) {
    const list = [...AGENT_IDS.map((id) => this.chars[id]), this.ceo];
    for (let t = 0; t < seconds; t += h) {
      this.onTick(h);
      for (const c of list) c.update(h, list, this.camera);
      onStep?.();
    }
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    window.removeEventListener('resize', this.resize);
    this.renderer.dispose();
    this.host.innerHTML = '';
  }
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!));
}
