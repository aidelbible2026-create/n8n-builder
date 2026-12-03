import type { AgentId, LocationId } from '../../shared/types';

/**
 * Single source of truth for the office floor plan (metres).
 * x: west(-) → east(+), z: north(-, windows) → south(+). Floor y = 0.
 * Used by: the 3D builder, the nav-grid (pathfinding), the minimap.
 */

export const FLOOR = { minX: -14, maxX: 14, minZ: -9, maxZ: 9 };
export const WALL_H = 3.2;

export interface Rect { x0: number; z0: number; x1: number; z1: number }
export interface Spot { x: number; z: number; face: number; sit?: boolean; seatY?: number } // face = yaw (rad), 0 → +z

export interface WallSeg { a: [number, number]; b: [number, number]; kind: 'solid' | 'glass' | 'window'; }

/** Wall segments (door gaps are simply omitted). */
export const WALLS: WallSeg[] = [
  // outer
  { a: [-14, -9], b: [14, -9], kind: 'window' },
  { a: [-14, -9], b: [-14, 9], kind: 'solid' },
  { a: [14, -9], b: [14, 9], kind: 'solid' },
  { a: [-14, 9], b: [-2, 9], kind: 'solid' },
  { a: [2, 9], b: [14, 9], kind: 'solid' },
  // meeting room (x -14..-6, z -9..-2), door on east side z -4.7..-2.9
  { a: [-6, -9], b: [-6, -4.7], kind: 'glass' },
  { a: [-6, -2.9], b: [-6, -2], kind: 'glass' },
  { a: [-14, -2], b: [-6, -2], kind: 'glass' },
  // CEO office (x 6..14, z -9..-2), door on west side
  { a: [6, -9], b: [6, -4.7], kind: 'glass' },
  { a: [6, -2.9], b: [6, -2], kind: 'glass' },
  { a: [6, -2], b: [14, -2], kind: 'glass' },
  // server / archive room (x 8..14, z 2.5..9), door on west side z 4.4..6.2
  { a: [8, 2.5], b: [14, 2.5], kind: 'solid' },
  { a: [8, 2.5], b: [8, 4.4], kind: 'glass' },
  { a: [8, 6.2], b: [8, 9], kind: 'glass' },
];

/** Static furniture footprints that block walking. */
export interface Furniture { id: string; rect: Rect; kind: string }

const DESK_W = 1.6, DESK_D = 0.8;
// Bench of 6 desks: row A (north) faces south, row B (south) faces north.
const ROW_A_Z = -4.6, ROW_B_Z = -3.8;
const COLS = [-3.2, 0, 3.2];

export const DESKS: { agent: AgentId; cx: number; cz: number; facing: 1 | -1 }[] = [
  { agent: 'ATLAS', cx: COLS[0], cz: ROW_A_Z, facing: 1 },
  { agent: 'LUMI', cx: COLS[1], cz: ROW_A_Z, facing: 1 },
  { agent: 'NOAH', cx: COLS[2], cz: ROW_A_Z, facing: 1 },
  { agent: 'CODE', cx: COLS[0], cz: ROW_B_Z, facing: -1 },
  { agent: 'PIXEL', cx: COLS[1], cz: ROW_B_Z, facing: -1 },
  { agent: 'CHECK', cx: COLS[2], cz: ROW_B_Z, facing: -1 },
];

export const FURNITURE: Furniture[] = [
  ...DESKS.map((d) => ({ id: `desk_${d.agent}`, kind: 'desk', rect: { x0: d.cx - DESK_W / 2, z0: d.cz - DESK_D / 2, x1: d.cx + DESK_W / 2, z1: d.cz + DESK_D / 2 } })),
  // meeting table
  { id: 'meeting_table', kind: 'table', rect: { x0: -12.1, z0: -6.3, x1: -7.9, z1: -4.7 } },
  { id: 'meeting_display', kind: 'display', rect: { x0: -14, z0: -7.2, x1: -13.6, z1: -3.8 } },
  // CEO
  { id: 'ceo_desk', kind: 'desk', rect: { x0: 9.8, z0: -6.9, x1: 12.2, z1: -6.0 } },
  { id: 'ceo_shelf', kind: 'shelf', rect: { x0: 9.0, z0: -9, x1: 13.0, z1: -8.55 } },
  { id: 'ceo_sofa', kind: 'sofa', rect: { x0: 6.4, z0: -8.6, x1: 7.4, z1: -6.2 } },
  // lounge
  { id: 'lounge_counter', kind: 'counter', rect: { x0: -14, z0: 2.2, x1: -13.2, z1: 7.0 } },
  { id: 'lounge_sofa', kind: 'sofa', rect: { x0: -10.8, z0: 7.4, x1: -7.2, z1: 8.4 } },
  { id: 'lounge_sofa2', kind: 'sofa', rect: { x0: -7.0, z0: 4.4, x1: -6.1, z1: 7.4 } },
  { id: 'lounge_table', kind: 'table', rect: { x0: -9.6, z0: 5.4, x1: -8.0, z1: 6.4 } },
  // server room
  ...[3.4, 4.6, 5.8, 7.0].map((z, i) => ({ id: `rack_${i}`, kind: 'rack', rect: { x0: 13.2, z0: z - 0.5, x1: 14, z1: z + 0.5 } })),
  { id: 'archive_cab', kind: 'cabinet', rect: { x0: 9.2, z0: 8.4, x1: 12.6, z1: 9 } },
  // bookshelves along open office west, plants
  { id: 'bookshelf_w', kind: 'shelf', rect: { x0: -5.6, z0: 0.6, x1: -5.1, z1: 3.6 } },
  { id: 'reception', kind: 'counter', rect: { x0: -1.6, z0: 6.6, x1: 1.6, z1: 7.4 } },
  { id: 'plant1', kind: 'plant', rect: { x0: -5.5, z0: -8.6, x1: -4.9, z1: -8.0 } },
  { id: 'plant2', kind: 'plant', rect: { x0: 4.9, z0: -8.6, x1: 5.5, z1: -8.0 } },
  { id: 'plant3', kind: 'plant', rect: { x0: 4.6, z0: 1.2, x1: 5.2, z1: 1.8 } },
  { id: 'plant4', kind: 'plant', rect: { x0: -2.9, z0: 8.2, x1: -2.3, z1: 8.8 } },
  { id: 'plant5', kind: 'plant', rect: { x0: 2.3, z0: 8.2, x1: 2.9, z1: 8.8 } },
  { id: 'print', kind: 'cabinet', rect: { x0: 5.2, z0: -1.2, x1: 6.0, z1: -0.4 } },
  // lobby: visitor armchairs + side table by the entrance, structural columns
  { id: 'visitor_seats', kind: 'sofa', rect: { x0: 3.9, z0: 7.7, x1: 6.3, z1: 8.6 } },
  { id: 'column_w', kind: 'column', rect: { x0: -5.23, z0: 0.17, x1: -4.77, z1: 0.63 } },
  { id: 'column_e', kind: 'column', rect: { x0: 5.27, z0: 2.27, x1: 5.73, z1: 2.73 } },
];

export const ROOMS: { id: LocationId | 'OPEN'; label: string; rect: Rect; color: string }[] = [
  { id: 'MEETING_ROOM', label: '공동회의실', rect: { x0: -14, z0: -9, x1: -6, z1: -2 }, color: '#6366f1' },
  { id: 'CEO_OFFICE', label: '대표실', rect: { x0: 6, z0: -9, x1: 14, z1: -2 }, color: '#eab308' },
  { id: 'LOUNGE', label: '휴게 공간', rect: { x0: -14, z0: 1.5, x1: -6, z1: 9 }, color: '#22c55e' },
  { id: 'SERVER_ROOM', label: '서버·자료보관', rect: { x0: 8, z0: 2.5, x1: 14, z1: 9 }, color: '#64748b' },
  { id: 'OPEN', label: '업무 공간', rect: { x0: -5, z0: -8, x1: 5, z1: 0 }, color: '#38bdf8' },
];

// ── Spots ─────────────────────────────────────────────
const SEAT_OFFSET = 0.72; // distance from desk centre to seated hips

export function deskSeat(agent: AgentId): Spot {
  const d = DESKS.find((x) => x.agent === agent)!;
  // facing 1 → person north of desk looking south (+z): yaw 0
  const z = d.cz - d.facing * SEAT_OFFSET;
  return { x: d.cx, z, face: d.facing === 1 ? 0 : Math.PI, sit: true, seatY: 0.47 };
}

/** Where a visitor stands next to someone's desk. slot 0 / 1 (left / right) */
export function deskVisitSpot(agent: AgentId, slot = 0): Spot {
  const s = deskSeat(agent);
  const d = DESKS.find((x) => x.agent === agent)!;
  const side = slot === 0 ? 1 : -1;
  const x = s.x + side * 0.95;
  const z = s.z - d.facing * 0.1;
  // face toward the seated person
  const face = Math.atan2(s.x - x, s.z - z);
  return { x, z, face };
}

export const MEETING_SEATS: Spot[] = (() => {
  const seats: Spot[] = [];
  seats.push({ x: -12.75, z: -5.5, face: Math.PI / 2, sit: true, seatY: 0.47 }); // head (near display)
  for (const x of [-11.2, -10.0, -8.8]) seats.push({ x, z: -6.95, face: 0, sit: true, seatY: 0.47 });
  for (const x of [-11.2, -10.0, -8.8]) seats.push({ x, z: -4.05, face: Math.PI, sit: true, seatY: 0.47 });
  seats.push({ x: -7.25, z: -5.5, face: -Math.PI / 2, sit: true, seatY: 0.47 });
  return seats;
})();

export const CEO_SEAT: Spot = { x: 11, z: -7.55, face: 0, sit: true, seatY: 0.5 };
export const CEO_VISIT: Spot[] = [
  { x: 10.4, z: -5.25, face: Math.PI },
  { x: 11.6, z: -5.25, face: Math.PI },
  { x: 9.3, z: -5.0, face: Math.PI * 0.85 },
];

export const LOUNGE_SPOTS: Spot[] = [
  { x: -9.9, z: 7.45, face: Math.PI, sit: true, seatY: 0.44 },
  { x: -8.2, z: 7.45, face: Math.PI, sit: true, seatY: 0.44 },
  { x: -6.95, z: 5.9, face: -Math.PI / 2, sit: true, seatY: 0.44 },
  { x: -12.6, z: 3.4, face: -Math.PI / 2 },
  { x: -12.6, z: 5.0, face: -Math.PI / 2 },
  { x: -11.0, z: 4.2, face: Math.PI * 0.75 },
];

export const SERVER_SPOTS: Spot[] = [
  { x: 12.4, z: 4.0, face: Math.PI / 2 },
  { x: 12.4, z: 6.4, face: Math.PI / 2 },
  { x: 10.9, z: 7.7, face: 0 },
];

export function locationCenter(loc: LocationId): { x: number; z: number } {
  switch (loc) {
    case 'CEO_OFFICE': return { x: 10.5, z: -5.5 };
    case 'MEETING_ROOM': return { x: -10, z: -5.5 };
    case 'LOUNGE': return { x: -9.5, z: 5.5 };
    case 'SERVER_ROOM': return { x: 11.5, z: 5.5 };
    default: {
      const a = loc.replace('DESK_', '') as AgentId;
      const s = deskSeat(a);
      return { x: s.x, z: s.z };
    }
  }
}
