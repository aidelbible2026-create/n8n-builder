// Navigation soak test — runs INSIDE the page (window.__world / __layout), driven by tests/browser-tests.ts (npm run test:browser).
// Sends every agent to random real destinations many times and checks:
//   - everyone arrives (no permanent stalls)
//   - nobody walks through walls / furniture (solidSteps must be 0; marginSteps = brushing the 0.3 m safety margin)
//   - walking agents do not overlap each other
(() => {
  const w = window.__world, L = window.__layout, d = window.__director;
  const ids = ['ATLAS', 'LUMI', 'NOAH', 'CODE', 'PIXEL', 'CHECK'];
  const saveTick = w.onTick; w.onTick = () => {}; // isolate from the director
  const pool = [
    ...ids.map((a) => L.deskSeat(a)), ...ids.flatMap((a) => [L.deskVisitSpot(a, 0), L.deskVisitSpot(a, 1)]),
    ...L.MEETING_SEATS, ...L.CEO_VISIT, ...L.LOUNGE_SPOTS, ...L.SERVER_SPOTS,
  ];
  let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const res = { trials: 0, commands: 0, arrived: 0, notArrived: [], solidSteps: 0, marginSteps: 0, walkSteps: 0, overlapSteps: 0, minPairDist: 9, maxTravelTime: 0 };
  for (let trial = 0; trial < (window.__soakTrials || 40); trial++) {
    res.trials++;
    const used = new Set(); const arrived = {}; const target = {};
    for (const id of ids) {
      let k; do { k = Math.floor(rnd() * pool.length); } while (used.has(k)); used.add(k);
      target[id] = pool[k]; arrived[id] = false; res.commands++;
      w.chars[id].command({ spot: pool[k], activity: 'idle', lookAt: null, onArrive: () => { arrived[id] = true; } });
    }
    let t = 0;
    while (t < 90 && !ids.every((id) => arrived[id])) {
      w.simulate(0.2, 0.04, () => {
        for (const id of ids) {
          const c = w.chars[id];
          if (c.phase !== 'walking') continue;
          res.walkSteps++;
          if (w.nav.isSolidWorld(c.pos.x, c.pos.z)) res.solidSteps++;
          if (!w.nav.isFreeWorld(c.pos.x, c.pos.z)) {
            // leaving / entering a spot that itself lies inside an inflated cell is legitimate
            const near = (s) => s && Math.hypot(s.x - c.pos.x, s.z - c.pos.z) < 1.0;
            if (!near(target[id]) && !pool.some((s) => near(s))) res.marginSteps++;
          }
          for (const o of ids) if (o < id) {
            const p = w.chars[o]; if (p.phase !== 'walking') continue;
            const dd = Math.hypot(p.pos.x - c.pos.x, p.pos.z - c.pos.z);
            if (dd < res.minPairDist) res.minPairDist = dd;
            if (dd < 0.3) { res.overlapSteps++; if ((res.overlapSamples ??= []).length < 6 && res.overlapSteps % 30 === 1) res.overlapSamples.push({ trial, a: id, b: o, dd: +dd.toFixed(2), pa: [+c.pos.x.toFixed(2), +c.pos.z.toFixed(2)], sa: +c.speed.toFixed(2), sb: +p.speed.toFixed(2), ta: [target[id].x, target[id].z], tb: [target[o].x, target[o].z], sq: [c.squeezeT, p.squeezeT] }); }
          }
        }
      });
      t += 0.2;
    }
    res.maxTravelTime = Math.max(res.maxTravelTime, t);
    for (const id of ids) { if (arrived[id]) res.arrived++; else res.notArrived.push({ trial, id, phase: w.chars[id].phase, pos: [+w.chars[id].pos.x.toFixed(2), +w.chars[id].pos.z.toFixed(2)], target: [target[id].x, target[id].z, !!target[id].sit], all: ids.map((o) => [o, w.chars[o].phase, +w.chars[o].pos.x.toFixed(2), +w.chars[o].pos.z.toFixed(2), +w.chars[o].speed.toFixed(2), w.chars[o].path?.length, +(w.chars[o].yaw).toFixed(2)]) }); }
  }
  w.onTick = saveTick; d.resetPositions();
  res.minPairDist = +res.minPairDist.toFixed(2);
  return res;
})()
