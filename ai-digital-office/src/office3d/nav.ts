import { FLOOR, FURNITURE, WALLS } from './layout';

/**
 * Grid navigation: 0.2 m cells, obstacles inflated by the character radius,
 * 8-connected A* with octile heuristic, then line-of-sight string pulling so
 * characters walk natural straight segments instead of grid zig-zags.
 */
export const CELL = 0.2;
const RADIUS = 0.3;

export class NavGrid {
  readonly w: number;
  readonly h: number;
  readonly blocked: Uint8Array;
  /** un-inflated obstacles (real walls / furniture bodies) — nobody may ever stand inside these */
  readonly solid: Uint8Array;

  constructor() {
    this.w = Math.round((FLOOR.maxX - FLOOR.minX) / CELL);
    this.h = Math.round((FLOOR.maxZ - FLOOR.minZ) / CELL);
    this.blocked = new Uint8Array(this.w * this.h);
    // border
    for (let i = 0; i < this.w; i++) for (let j = 0; j < this.h; j++) {
      const { x, z } = this.toWorld(i, j);
      if (x < FLOOR.minX + RADIUS || x > FLOOR.maxX - RADIUS || z < FLOOR.minZ + RADIUS || z > FLOOR.maxZ - RADIUS) this.blocked[j * this.w + i] = 1;
    }
    for (const wseg of WALLS) this.blockSegment(wseg.a, wseg.b, 0.08 + RADIUS);
    for (const f of FURNITURE) this.blockRect(f.rect.x0 - RADIUS, f.rect.z0 - RADIUS, f.rect.x1 + RADIUS, f.rect.z1 + RADIUS);
    // real bodies (small margin only)
    const inflated = this.blocked;
    this.solid = new Uint8Array(this.w * this.h);
    (this as { blocked: Uint8Array }).blocked = this.solid;
    for (const wseg of WALLS) this.blockSegment(wseg.a, wseg.b, 0.1);
    for (const f of FURNITURE) this.blockRect(f.rect.x0 + 0.05, f.rect.z0 + 0.05, f.rect.x1 - 0.05, f.rect.z1 - 0.05);
    (this as { blocked: Uint8Array }).blocked = inflated;
  }
  isSolidWorld(x: number, z: number) { const c = this.toCell(x, z); return !this.inBounds(c.i, c.j) || !!this.solid[c.j * this.w + c.i]; }

  toCell(x: number, z: number) {
    return { i: Math.floor((x - FLOOR.minX) / CELL), j: Math.floor((z - FLOOR.minZ) / CELL) };
  }
  toWorld(i: number, j: number) {
    return { x: FLOOR.minX + (i + 0.5) * CELL, z: FLOOR.minZ + (j + 0.5) * CELL };
  }
  inBounds(i: number, j: number) { return i >= 0 && j >= 0 && i < this.w && j < this.h; }
  isFree(i: number, j: number) { return this.inBounds(i, j) && !this.blocked[j * this.w + i]; }
  isFreeWorld(x: number, z: number) { const c = this.toCell(x, z); return this.isFree(c.i, c.j); }

  private blockRect(x0: number, z0: number, x1: number, z1: number) {
    const a = this.toCell(x0, z0), b = this.toCell(x1, z1);
    for (let j = Math.max(0, a.j); j <= Math.min(this.h - 1, b.j); j++)
      for (let i = Math.max(0, a.i); i <= Math.min(this.w - 1, b.i); i++) this.blocked[j * this.w + i] = 1;
  }

  private blockSegment(a: [number, number], b: [number, number], r: number) {
    const x0 = Math.min(a[0], b[0]) - r, x1 = Math.max(a[0], b[0]) + r;
    const z0 = Math.min(a[1], b[1]) - r, z1 = Math.max(a[1], b[1]) + r;
    this.blockRect(x0, z0, x1, z1);
  }

  nearestFree(x: number, z: number) {
    const c = this.toCell(x, z);
    if (this.isFree(c.i, c.j)) return this.toWorld(c.i, c.j);
    for (let r = 1; r < 30; r++) {
      let best: { i: number; j: number; d: number } | null = null;
      for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
        if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
        const i = c.i + di, j = c.j + dj;
        if (this.isFree(i, j)) { const d = di * di + dj * dj; if (!best || d < best.d) best = { i, j, d }; }
      }
      if (best) return this.toWorld(best.i, best.j);
    }
    return { x, z };
  }

  /** Line of sight on the grid (sampled every 0.1 m). */
  los(ax: number, az: number, bx: number, bz: number, extra?: (i: number, j: number) => boolean) {
    const dx = bx - ax, dz = bz - az;
    const n = Math.ceil(Math.hypot(dx, dz) / (CELL * 0.5));
    for (let k = 0; k <= n; k++) {
      const t = n === 0 ? 0 : k / n;
      const c = this.toCell(ax + dx * t, az + dz * t);
      if (!this.isFree(c.i, c.j) || (extra && extra(c.i, c.j))) return false;
    }
    return true;
  }

  /**
   * A* path from (sx,sz) to (tx,tz). `avoid` marks extra temporary obstacles
   * (e.g. cells occupied by standing characters). Returns smoothed waypoints.
   */
  findPath(sx: number, sz: number, tx: number, tz: number, avoid?: (i: number, j: number) => boolean): { x: number; z: number }[] | null {
    const s0 = this.nearestFree(sx, sz);
    const t0 = this.nearestFree(tx, tz);
    const s = this.toCell(s0.x, s0.z), t = this.toCell(t0.x, t0.z);
    const W = this.w, N = this.w * this.h;
    const g = new Float32Array(N).fill(Infinity);
    const came = new Int32Array(N).fill(-1);
    const closed = new Uint8Array(N);
    const heap = new MinHeap();
    const sIdx = s.j * W + s.i, tIdx = t.j * W + t.i;
    const h = (i: number, j: number) => { const dx = Math.abs(i - t.i), dy = Math.abs(j - t.j); return (dx + dy) + (Math.SQRT2 - 2) * Math.min(dx, dy); };
    g[sIdx] = 0; heap.push(sIdx, h(s.i, s.j));
    const blockedAt = (i: number, j: number) => !this.isFree(i, j) || (!!avoid && avoid(i, j) && !(i === t.i && j === t.j));
    let found = false;
    let iter = 0;
    while (heap.size && iter++ < 60000) {
      const cur = heap.pop();
      if (cur === tIdx) { found = true; break; }
      if (closed[cur]) continue;
      closed[cur] = 1;
      const ci = cur % W, cj = (cur / W) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj;
        if (blockedAt(ni, nj)) continue;
        if (di && dj && (blockedAt(ci + di, cj) || blockedAt(ci, cj + dj))) continue; // no corner cutting
        const ni2 = nj * W + ni;
        const ng = g[cur] + (di && dj ? Math.SQRT2 : 1);
        if (ng < g[ni2]) { g[ni2] = ng; came[ni2] = cur; heap.push(ni2, ng + h(ni, nj)); }
      }
    }
    if (!found) return null;
    const cells: { x: number; z: number }[] = [];
    for (let c = tIdx; c !== -1; c = came[c]) cells.push(this.toWorld(c % W, (c / W) | 0));
    cells.reverse();
    cells[0] = { x: sx, z: sz };
    cells[cells.length - 1] = { x: t0.x, z: t0.z };
    // string pulling
    const out = [cells[0]];
    let anchor = 0;
    for (let k = 2; k < cells.length; k++) {
      if (!this.los(cells[anchor].x, cells[anchor].z, cells[k].x, cells[k].z, avoid)) {
        out.push(cells[k - 1]);
        anchor = k - 1;
      }
    }
    out.push(cells[cells.length - 1]);
    return out;
  }
}

class MinHeap {
  private ids: number[] = [];
  private keys: number[] = [];
  get size() { return this.ids.length; }
  push(id: number, key: number) {
    this.ids.push(id); this.keys.push(key);
    let i = this.ids.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.keys[p] <= key) break;
      this.ids[i] = this.ids[p]; this.keys[i] = this.keys[p];
      i = p;
    }
    this.ids[i] = id; this.keys[i] = key;
  }
  pop() {
    const top = this.ids[0];
    const lastId = this.ids.pop()!, lastKey = this.keys.pop()!;
    if (this.ids.length) {
      let i = 0;
      const n = this.ids.length;
      while (true) {
        const l = 2 * i + 1, r = l + 1;
        let m = i, mk = lastKey;
        if (l < n && this.keys[l] < mk) { m = l; mk = this.keys[l]; }
        if (r < n && this.keys[r] < mk) { m = r; mk = this.keys[r]; }
        if (m === i) break;
        this.ids[i] = this.ids[m]; this.keys[i] = this.keys[m];
        i = m;
      }
      this.ids[i] = lastId; this.keys[i] = lastKey;
    }
    return top;
  }
}
