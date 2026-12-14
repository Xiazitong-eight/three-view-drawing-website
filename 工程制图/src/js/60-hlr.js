/* ============================================================
   Orthographic views and hidden-line removal
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const M = DG.mesh;
  const { vdot, vsub, vadd, vmul, vdist, vlerp, clamp } = U;

  const VIEWS = {
    front: {
      id: 'front', title: '主视图', short: '主', plane: 'V',
      u: [1, 0, 0], v: [0, -1, 0], depth: [0, 0, 1], dir: [0, 0, 1],
      planeAxis: 'z', planeSign: -1, color: '#4c7fbd'
    },
    top: {
      id: 'top', title: '俯视图', short: '俯', plane: 'H',
      u: [1, 0, 0], v: [0, 0, 1], depth: [0, 1, 0], dir: [0, 1, 0],
      planeAxis: 'y', planeSign: -1, color: '#b08844'
    },
    left: {
      id: 'left', title: '左视图', short: '左', plane: 'W',
      u: [0, 0, 1], v: [0, -1, 0], depth: [-1, 0, 0], dir: [-1, 0, 0],
      planeAxis: 'x', planeSign: 1, color: '#4a8f83'
    }
  };

  const VIEW_LIST = [VIEWS.front, VIEWS.top, VIEWS.left];

  function projectPoint(p, view) {
    return [vdot(p, view.u), vdot(p, view.v), vdot(p, view.depth)];
  }

  function lineLen2D(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }

  function prepareOccluders(mesh, view) {
    const list = [];
    const eps = Math.max(1e-5, mesh.bounds.radius * 8e-5);
    for (const poly of mesh.polygons) {
      const vs = poly.vertices;
      const p2 = new Array(vs.length);
      let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
      let minD = Infinity, maxD = -Infinity;
      for (let i = 0; i < vs.length; i++) {
        const q = projectPoint(vs[i], view);
        p2[i] = [q[0], q[1]];
        if (q[0] < minU) minU = q[0];
        if (q[0] > maxU) maxU = q[0];
        if (q[1] < minV) minV = q[1];
        if (q[1] > maxV) maxV = q[1];
        if (q[2] < minD) minD = q[2];
        if (q[2] > maxD) maxD = q[2];
      }
      if (maxU - minU < 1e-8 && maxV - minV < 1e-8) continue;
      const n = poly.plane.n;
      const denom = vdot(n, view.depth);
      if (Math.abs(denom) < 1e-8) continue;
      list.push({
        pts: p2,
        minU: minU - eps, maxU: maxU + eps, minV: minV - eps, maxV: maxV + eps,
        minD, maxD,
        denom,
        nU: vdot(n, view.u),
        nV: vdot(n, view.v),
        w: poly.plane.w
      });
    }
    return list;
  }

  function pointOccluded(u, v, depth, occluders, eps) {
    for (let i = 0; i < occluders.length; i++) {
      const q = occluders[i];
      if (u < q.minU || u > q.maxU || v < q.minV || v > q.maxV) continue;
      if (q.maxD <= depth + eps) continue;
      if (!U.pointInConvexPolygon2D([u, v], q.pts)) continue;
      const qd = (q.w - u * q.nU - v * q.nV) / q.denom;
      if (qd > depth + eps) return true;
    }
    return false;
  }

  function classifyAt(t, edge, view, occluders, eps) {
    const p = vlerp(edge.a, edge.b, t);
    const q = projectPoint(p, view);
    return pointOccluded(q[0], q[1], q[2], occluders, eps);
  }

  function buildView(mesh, viewId) {
    const view = VIEWS[viewId] || VIEWS.front;
    const topo = M.ensureTopology(mesh);
    const occluders = prepareOccluders(mesh, view);
    const eps = Math.max(1e-5, mesh.bounds.radius * 1.2e-4);
    const segments = [];
    let sampleCount = 0;

    const candidates = [];
    for (const e of topo.edges) {
      if (!e.smooth) {
        candidates.push({ edge: e, silhouette: false });
      } else if (e.groups.length === 2) {
        const d1 = vdot(e.groups[0].n, view.dir);
        const d2 = vdot(e.groups[1].n, view.dir);
        if (d1 * d2 <= 0) candidates.push({ edge: e, silhouette: true });
      }
    }

    // Mark sharp edges that lie on the visible silhouette of this view.
    for (const cand of candidates) {
      const e = cand.edge;
      if (cand.silhouette || e.groups.length !== 2) continue;
      const d1 = vdot(e.groups[0].n, view.dir);
      const d2 = vdot(e.groups[1].n, view.dir);
      const front1 = d1 > 1e-7;
      const front2 = d2 > 1e-7;
      cand.outline = front1 !== front2;
    }

    for (const cand of candidates) {
      const e = cand.edge;
      const a2 = projectPoint(e.a, view);
      const b2 = projectPoint(e.b, view);
      const screenLen = Math.hypot(a2[0] - b2[0], a2[1] - b2[1]);
      if (screenLen < 1e-5) continue;
      const worldLen = vdist(e.a, e.b);
      const n = clamp(Math.ceil(screenLen * 28), 10, 64);
      sampleCount += n;
      const hidden = new Array(n + 1);
      for (let i = 0; i <= n; i++) {
        hidden[i] = classifyAt(i / n, e, view, occluders, eps);
      }

      // Refine visibility transitions and build runs.
      const runs = [];
      let start = 0;
      let current = hidden[0];
      for (let i = 1; i <= n; i++) {
        if (hidden[i] !== current) {
          let lo = (i - 1) / n, hi = i / n;
          for (let k = 0; k < 8; k++) {
            const mid = (lo + hi) * 0.5;
            if (classifyAt(mid, e, view, occluders, eps) === current) lo = mid;
            else hi = mid;
          }
          const split = (lo + hi) * 0.5;
          if (split > start + 1e-7) runs.push({ t0: start, t1: split, hidden: current });
          start = split;
          current = hidden[i];
        }
      }
      if (1 > start + 1e-7) runs.push({ t0: start, t1: 1, hidden: current });

      for (const run of runs) {
        if (cand.silhouette && run.hidden) continue;
        if (run.t1 - run.t0 < 1e-5) continue;
        const p0 = vlerp(e.a, e.b, run.t0);
        const p1 = vlerp(e.a, e.b, run.t1);
        const q0 = projectPoint(p0, view);
        const q1 = projectPoint(p1, view);
        if (Math.hypot(q0[0] - q1[0], q0[1] - q1[1]) < 1e-6) continue;
        segments.push({
          a: [q0[0], q0[1]], b: [q1[0], q1[1]],
          hidden: run.hidden,
          silhouette: cand.silhouette,
          outline: !!cand.outline,
          edgeId: e.id,
          worldA: p0, worldB: p1,
          t0: run.t0, t1: run.t1
        });
      }
    }

    // projected bounds from vertices + segments
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (const poly of mesh.polygons) {
      for (const p of poly.vertices) {
        const q = projectPoint(p, view);
        if (q[0] < minU) minU = q[0];
        if (q[0] > maxU) maxU = q[0];
        if (q[1] < minV) minV = q[1];
        if (q[1] > maxV) maxV = q[1];
      }
    }
    if (!isFinite(minU)) { minU = -1; maxU = 1; minV = -1; maxV = 1; }

    return {
      view,
      segments,
      bounds: { minU, maxU, minV, maxV, width: maxU - minU, height: maxV - minV },
      occluders,
      stats: { edges: candidates.length, samples: sampleCount, segments: segments.length }
    };
  }

  function buildAllViews(mesh) {
    return {
      front: buildView(mesh, 'front'),
      top: buildView(mesh, 'top'),
      left: buildView(mesh, 'left')
    };
  }

  function centerLines(mesh, viewId) {
    if (!mesh || !mesh.showCenterline) return [];
    const view = VIEWS[viewId];
    const b = mesh.bounds;
    let minU, maxU, minV, maxV;
    const pts = [
      [b.min[0], b.min[1], b.min[2]], [b.max[0], b.min[1], b.min[2]],
      [b.min[0], b.max[1], b.min[2]], [b.max[0], b.max[1], b.min[2]],
      [b.min[0], b.min[1], b.max[2]], [b.max[0], b.min[1], b.max[2]],
      [b.min[0], b.max[1], b.max[2]], [b.max[0], b.max[1], b.max[2]]
    ];
    minU = Infinity; maxU = -Infinity; minV = Infinity; maxV = -Infinity;
    for (const p of pts) {
      const q = projectPoint(p, view);
      if (q[0] < minU) minU = q[0];
      if (q[0] > maxU) maxU = q[0];
      if (q[1] < minV) minV = q[1];
      if (q[1] > maxV) maxV = q[1];
    }
    const lines = [];
    const ext = Math.max(0.08, (maxV - minV) * 0.07);
    const uAxis = mesh.centerAxisU == null ? 0 : mesh.centerAxisU;
    const vAxis = mesh.centerAxisV == null ? 0 : mesh.centerAxisV;
    lines.push({ a: [uAxis, minV - ext], b: [uAxis, maxV + ext], kind: 'v' });
    if (viewId === 'top' || (mesh.primitiveId === 'sphere')) {
      lines.push({ a: [minU - ext, vAxis], b: [maxU + ext, vAxis], kind: 'h' });
    }
    return lines;
  }

  DG.hlr = { VIEWS, VIEW_LIST, projectPoint, buildView, buildAllViews, prepareOccluders, pointOccluded, centerLines };
})(window);
