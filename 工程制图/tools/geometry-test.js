'use strict';
global.window = global;
const path = require('path');
const base = path.join(__dirname, '..', 'src', 'js');
require(path.join(base, '00-util.js'));
require(path.join(base, '10-mesh.js'));
require(path.join(base, '20-csg.js'));
require(path.join(base, '30-primitives.js'));
require(path.join(base, '60-hlr.js'));

const DG = global.DG;
const P = DG.primitives, M = DG.mesh, CSG = DG.csg, HLR = DG.hlr, U = DG.util;

function report(name, mesh) {
  const topo = M.buildTopology(mesh);
  const open = topo.edges.filter(e => e.groups.length !== 2);
  return {
    name,
    polys: mesh.polygons.length,
    volume: +mesh.volume.toFixed(5),
    groups: topo.groups.length,
    edges: topo.edges.length,
    open: open.length,
    openSample: open.slice(0, 3).map(e => ({ a: e.a.map(v => +v.toFixed(3)), b: e.b.map(v => +v.toFixed(3)), g: e.groups.length }))
  };
}

const results = [];
for (const def of P.allSolids()) {
  try {
    const m = P.build(def.id);
    results.push(report(def.id, m));
  } catch (e) {
    results.push({ name: def.id, error: e.stack });
  }
}

function findFace(mesh) {
  const topo = M.ensureTopology(mesh);
  let best = null, bestScore = -1e9;
  for (const g of topo.groups) {
    if (g.n[1] < -0.75) continue;
    const score = g.n[2] - (g.n[1] > 0.96 ? 0.5 : 0);
    if (score > bestScore) { bestScore = score; best = g; }
  }
  let c = [0, 0, 0], n = 0;
  for (const p of best.polygons) for (const v of p.vertices) { c = U.vadd(c, v); n++; }
  return { point: U.vmul(c, 1 / n), normal: best.n };
}

function planeOp(mesh, spec) {
  const b = mesh.bounds;
  const cp = CSG.makeCutPlane(b.center, b.radius, spec.azimuth, spec.tilt, spec.offset, spec.keepSide);
  return { type: 'plane', n: cp.normal.slice(), point: cp.point.slice(), keepSide: spec.keepSide, span: b.radius * 8 };
}
function notchOp(mesh, spec) {
  const f = findFace(mesh);
  return { type: 'notch', point: f.point, normal: f.normal, width: spec.width, height: spec.height, depth: spec.depth };
}
function apply(mesh, op) {
  if (op.type === 'plane') {
    const n = U.vnorm(op.n), S = Math.max(4, op.span || mesh.bounds.radius * 8);
    const sign = op.keepSide === 'negative' ? 1 : -1;
    const [u, v] = CSG.orthonormalBasis(n);
    const center = U.vadd(op.point, U.vmul(n, sign * S / 2));
    const cutter = CSG.boxMesh(center, u, v, n, S, S, S, { mat: 'cut' });
    return CSG.subtractMesh(mesh, cutter);
  }
  return CSG.applyNotch(mesh, op).mesh;
}

const presets = {
  'notched-pyramid': { primitive: 'pyramid4', notch: { width: 0.46, height: 0.43, depth: 0.46 } },
  'cut-pyramid-corner': { primitive: 'pyramid4', plane: { azimuth: 45, tilt: 90, offset: 0.18, keepSide: 'negative' } },
  'oblique-prism': { primitive: 'prism6', plane: { azimuth: 12, tilt: 58, offset: 0.2, keepSide: 'negative' } },
  'cylinder-oblique': { primitive: 'cylinder', plane: { azimuth: 0, tilt: 58, offset: 0.2, keepSide: 'negative' } },
  'cone-cut': { primitive: 'cone', plane: { azimuth: 25, tilt: 57, offset: 0.02, keepSide: 'negative' } }
};

for (const [name, spec] of Object.entries(presets)) {
  try {
    let mesh = P.build(spec.primitive);
    const before = mesh.volume;
    let op;
    if (spec.plane) op = planeOp(mesh, spec.plane);
    if (spec.notch) op = notchOp(mesh, spec.notch);
    mesh = apply(mesh, op);
    mesh.primitiveId = spec.primitive;
    mesh.title = name;
    const rec = report(name, mesh);
    rec.removed = +(before - mesh.volume).toFixed(5);
    const t0 = Date.now();
    const views = HLR.buildAllViews(mesh);
    rec.hlrMs = Date.now() - t0;
    rec.front = {
      segments: views.front.segments.length,
      visible: views.front.segments.filter(s => !s.hidden).length,
      hidden: views.front.segments.filter(s => s.hidden).length
    };
    rec.top = { segments: views.top.segments.length };
    rec.left = { segments: views.left.segments.length };
    results.push(rec);
  } catch (e) {
    results.push({ name, error: e.stack });
  }
}

console.log(JSON.stringify(results, null, 2));
