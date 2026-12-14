/* ============================================================
   Mesh, planar face grouping, feature-edge topology
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const { vsub, vcross, vdot, vlen, vnorm, vadd, vmul, vdist } = U;

  function cleanPoints(points, eps = 1e-7) {
    const out = [];
    for (let i = 0; i < points.length; i++) {
      const p = points[i];
      if (!out.length || vdist(p, out[out.length - 1]) > eps) out.push(p.slice());
    }
    if (out.length > 1 && vdist(out[0], out[out.length - 1]) <= eps) out.pop();
    return out;
  }

  function polygonArea3D(points) {
    let acc = [0, 0, 0];
    for (let i = 1; i < points.length - 1; i++) {
      acc = vadd(acc, vcross(vsub(points[i], points[0]), vsub(points[i + 1], points[0])));
    }
    return vlen(acc) * 0.5;
  }

  function makePolygon(points, shared) {
    const pts = cleanPoints(points);
    if (pts.length < 3) return null;
    const n = vnorm(vcross(vsub(pts[1], pts[0]), vsub(pts[2], pts[0])));
    if (vlen(n) < 0.5 || polygonArea3D(pts) < 1e-10) return null;
    return {
      vertices: pts,
      plane: { n, w: vdot(n, pts[0]) },
      shared: shared || { mat: 'body' }
    };
  }

  function polygonNormal(poly) {
    let n = [0, 0, 0];
    for (let i = 1; i < poly.vertices.length - 1; i++) {
      n = vadd(n, vcross(vsub(poly.vertices[i], poly.vertices[0]), vsub(poly.vertices[i + 1], poly.vertices[0])));
    }
    return vnorm(n);
  }

  function polygonCentroid(poly) {
    let c = [0, 0, 0];
    for (const p of poly.vertices) c = vadd(c, p);
    return vmul(c, 1 / poly.vertices.length);
  }

  function polygonPerimeter(poly) {
    let s = 0;
    for (let i = 0; i < poly.vertices.length; i++) {
      s += vdist(poly.vertices[i], poly.vertices[(i + 1) % poly.vertices.length]);
    }
    return s;
  }

  function meshFromPolygons(polygons) {
    const mesh = { polygons: polygons.filter(Boolean), topology: null };
    recomputeBounds(mesh);
    return mesh;
  }

  function recomputeBounds(mesh) {
    let min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const poly of mesh.polygons) {
      for (const p of poly.vertices) {
        if (p[0] < min[0]) min[0] = p[0];
        if (p[1] < min[1]) min[1] = p[1];
        if (p[2] < min[2]) min[2] = p[2];
        if (p[0] > max[0]) max[0] = p[0];
        if (p[1] > max[1]) max[1] = p[1];
        if (p[2] > max[2]) max[2] = p[2];
      }
    }
    if (!isFinite(min[0])) { min = [-1, -1, -1]; max = [1, 1, 1]; }
    const center = vmul(vadd(min, max), 0.5);
    const size = vsub(max, min);
    mesh.bounds = { min, max, center, size, radius: Math.max(0.5, vlen(size) * 0.5) };
    mesh.volume = Math.abs(meshSignedVolume(mesh));
    return mesh;
  }

  function meshSignedVolume(mesh) {
    let vol = 0;
    for (const poly of mesh.polygons) {
      const a = poly.vertices[0];
      for (let i = 1; i < poly.vertices.length - 1; i++) {
        const b = poly.vertices[i], c = poly.vertices[i + 1];
        vol += vdot(a, vcross(b, c)) / 6;
      }
    }
    return vol;
  }

  function meshCentroid(mesh) {
    let c = [0, 0, 0], total = 0;
    for (const poly of mesh.polygons) {
      const a = poly.vertices[0];
      for (let i = 1; i < poly.vertices.length - 1; i++) {
        const b = poly.vertices[i], c3 = poly.vertices[i + 1];
        const area = vlen(vcross(vsub(b, a), vsub(c3, a))) * 0.5;
        const centroid = vmul(vadd(vadd(a, b), c3), 1 / 3);
        c = vadd(c, vmul(centroid, area));
        total += area;
      }
    }
    return total > 1e-9 ? vmul(c, 1 / total) : (mesh.bounds ? mesh.bounds.center.slice() : [0, 0, 0]);
  }

  function meshSurfaceArea(mesh) {
    let s = 0;
    for (const poly of mesh.polygons) s += polygonArea3D(poly.vertices);
    return s;
  }

  function cleanMesh(mesh) {
    const out = [];
    for (const poly of mesh.polygons) {
      const pts = cleanPoints(poly.vertices, 1e-6);
      if (pts.length < 3) continue;
      // Remove collinear vertices which cause degenerate splits.
      const keep = [];
      for (let i = 0; i < pts.length; i++) {
        const a = pts[(i - 1 + pts.length) % pts.length];
        const b = pts[i];
        const c = pts[(i + 1) % pts.length];
        const cr = vlen(vcross(vsub(b, a), vsub(c, b)));
        if (cr > 1e-9) keep.push(b);
      }
      if (keep.length < 3) continue;
      const p = makePolygon(keep, poly.shared);
      if (p) out.push(p);
    }
    mesh.polygons = out;
    recomputeBounds(mesh);
    mesh.topology = null;
    return mesh;
  }

  /* ---------- topology: coplanar groups + feature edges ---------- */

  const Q = 1e5;
  const qkey = p => `${Math.round(p[0] * Q)},${Math.round(p[1] * Q)},${Math.round(p[2] * Q)}`;
  const ekey = (a, b) => {
    const ka = qkey(a), kb = qkey(b);
    return ka < kb ? ka + '|' + kb : kb + '|' + ka;
  };

  function pointOnSegment(p, a, b, tol) {
    const ab = vsub(b, a);
    const ap = vsub(p, a);
    const l2 = vdot(ab, ab);
    if (l2 < 1e-14) return false;
    const t = vdot(ap, ab) / l2;
    if (t <= 1e-6 || t >= 1 - 1e-6) return false;
    const proj = vadd(a, vmul(ab, t));
    return vdist(p, proj) <= tol;
  }

  function groupCoplanarFaces(mesh) {
    const groups = [];
    const tol = 1e-5;
    for (const poly of mesh.polygons) {
      const n = poly.plane.n, w = poly.plane.w;
      let g = null;
      for (const candidate of groups) {
        if (vdot(n, candidate.n) > 1 - 1e-8 && Math.abs(w - candidate.w) < tol) {
          g = candidate; break;
        }
      }
      if (!g) {
        g = { n: n.slice(), w, polygons: [], mat: poly.shared && poly.shared.mat || 'body' };
        groups.push(g);
      }
      g.polygons.push(poly);
      if (poly.shared && poly.shared.mat === 'cut') g.mat = 'cut';
    }
    return groups;
  }

  function groupBoundarySegments(group, meshScale) {
    const tol = Math.max(1e-6, meshScale * 1e-5);
    const verts = [];
    const seen = new Set();
    for (const poly of group.polygons) {
      for (const p of poly.vertices) {
        const k = qkey(p);
        if (!seen.has(k)) { seen.add(k); verts.push(p); }
      }
    }
    const counts = new Map();
    const segments = [];
    for (const poly of group.polygons) {
      const vs = poly.vertices;
      for (let i = 0; i < vs.length; i++) {
        let a = vs[i], b = vs[(i + 1) % vs.length];
        if (vdist(a, b) < tol) continue;
        // split at any group vertex that lies strictly inside this edge
        const inner = [];
        for (const p of verts) {
          if (pointOnSegment(p, a, b, tol)) inner.push(p);
        }
        if (inner.length) {
          const ab = vsub(b, a);
          const l2 = vdot(ab, ab);
          inner.sort((p, q) => vdot(vsub(p, a), ab) / l2 - vdot(vsub(q, a), ab) / l2);
          const chain = [a, ...inner, b];
          for (let j = 0; j < chain.length - 1; j++) addEdge(chain[j], chain[j + 1]);
        } else {
          addEdge(a, b);
        }
      }
    }
    function addEdge(a, b) {
      const k = ekey(a, b);
      const rec = counts.get(k);
      if (rec) rec.count++;
      else {
        const seg = { a: a.slice(), b: b.slice(), key: k, count: 1 };
        counts.set(k, seg);
        segments.push(seg);
      }
    }
    return segments.filter(s => s.count % 2 === 1).map(s => ({ a: s.a, b: s.b, key: s.key }));
  }

  function buildTopology(mesh, smoothAngleDeg) {
    if (!mesh || !mesh.polygons.length) return null;
    if (smoothAngleDeg == null) smoothAngleDeg = mesh.smoothAngleDeg || 18;
    const groups = groupCoplanarFaces(mesh);
    const tol = Math.max(1e-6, mesh.bounds.size[0] * 1e-5, mesh.bounds.size[1] * 1e-5, mesh.bounds.size[2] * 1e-5);
    const edgeMap = new Map();
    let gid = 0;
    for (const g of groups) {
      g.id = gid++;
      g.boundary = groupBoundarySegments(g, Math.max(mesh.bounds.radius, 1));
      g.material = g.mat || 'body';
      for (const seg of g.boundary) {
        let rec = edgeMap.get(seg.key);
        if (!rec) {
          rec = { a: seg.a, b: seg.b, key: seg.key, groups: [], normals: [], smooth: false, angle: 0 };
          edgeMap.set(seg.key, rec);
        }
        if (!rec.groups.includes(g)) rec.groups.push(g);
      }
    }

    const edges = [];
    for (const e of edgeMap.values()) {
      if (e.groups.length === 2) {
        const n1 = e.groups[0].n, n2 = e.groups[1].n;
        const dot = U.clamp(vdot(n1, n2), -1, 1);
        e.angle = Math.acos(dot) / U.DEG;
        e.smooth = e.angle < smoothAngleDeg;
      } else {
        e.angle = 90;
        e.smooth = false;
      }
      e.id = edges.length;
      e.kind = e.smooth ? 'smooth' : 'feature';
      edges.push(e);
    }

    // global vertex split pass across group boundaries, then dedupe
    const allVerts = [];
    const vSeen = new Set();
    for (const poly of mesh.polygons) for (const p of poly.vertices) {
      const k = qkey(p);
      if (!vSeen.has(k)) { vSeen.add(k); allVerts.push(p); }
    }

    const splitMap = new Map();
    for (const e of edges) {
      const inner = [];
      for (const p of allVerts) {
        if (pointOnSegment(p, e.a, e.b, tol)) inner.push(p);
      }
      if (!inner.length) {
        addSplit(e.a, e.b, e);
      } else {
        const ab = vsub(e.b, e.a), l2 = vdot(ab, ab);
        inner.sort((p, q) => vdot(vsub(p, e.a), ab) / l2 - vdot(vsub(q, e.a), ab) / l2);
        const chain = [e.a, ...inner, e.b];
        for (let i = 0; i < chain.length - 1; i++) addSplit(chain[i], chain[i + 1], e);
      }
    }
    function addSplit(a, b, e) {
      const k = ekey(a, b);
      let rec = splitMap.get(k);
      if (!rec) {
        rec = {
          a: a.slice(), b: b.slice(), key: k, groups: [], normals: [],
          smooth: e.smooth, kind: e.kind, angle: e.angle, mat: e.groups[0] && e.groups[0].mat || 'body'
        };
        splitMap.set(k, rec);
      }
      for (const g of e.groups) if (!rec.groups.includes(g)) rec.groups.push(g);
    }

    const lines = [];
    for (const e of splitMap.values()) {
      if (e.groups.length === 2) {
        const n1 = e.groups[0].n, n2 = e.groups[1].n;
        const dot = U.clamp(vdot(n1, n2), -1, 1);
        e.angle = Math.acos(dot) / U.DEG;
        e.smooth = e.angle < smoothAngleDeg;
      } else {
        e.angle = 90;
        e.smooth = false;
      }
      e.id = lines.length;
      e.kind = e.smooth ? 'smooth' : 'feature';
      e.mat = e.groups.some(g => g.mat === 'cut') ? 'cut' : ((e.groups[0] && e.groups[0].mat) || 'body');
      lines.push(e);
    }

    // group boundary segments now reference split edges
    const gidEdges = new Map();
    for (const e of lines) {
      for (const g of e.groups) {
        if (!gidEdges.has(g.id)) gidEdges.set(g.id, []);
        gidEdges.get(g.id).push(e);
      }
    }
    for (const g of groups) {
      g.edgeIds = (gidEdges.get(g.id) || []).map(e => e.id);
    }

    mesh.topology = {
      groups,
      edges: lines,
      edgeMap: splitMap,
      smoothAngle: smoothAngleDeg,
      stats: {
        polygons: mesh.polygons.length,
        groups: groups.length,
        edges: lines.length,
        feature: lines.filter(e => !e.smooth).length
      }
    };
    return mesh.topology;
  }

  function ensureTopology(mesh) {
    if (!mesh.topology) buildTopology(mesh);
    return mesh.topology;
  }

  function cloneMesh(mesh) {
    const polys = [];
    for (const poly of mesh.polygons) {
      const p = makePolygon(poly.vertices.map(v => v.slice()), poly.shared);
      if (p) polys.push(p);
    }
    const out = meshFromPolygons(polys);
    out.primitiveId = mesh.primitiveId;
    out.title = mesh.title;
    out.params = mesh.params ? JSON.parse(JSON.stringify(mesh.params)) : undefined;
    out.showCenterline = mesh.showCenterline;
    out.cutCount = mesh.cutCount || 0;
    out.smoothAngleDeg = mesh.smoothAngleDeg;
    out.topology = null;
    return out;
  }

  function refreshPolygon(poly) {
    const n = polygonNormal(poly);
    poly.plane = { n, w: vdot(n, poly.vertices[0]) };
    return poly;
  }

  function transformMesh(mesh, fn) {
    for (const poly of mesh.polygons) {
      poly.vertices = poly.vertices.map(v => fn(v.slice()));
      refreshPolygon(poly);
    }
    recomputeBounds(mesh);
    mesh.topology = null;
    return mesh;
  }

  function translateMesh(mesh, delta) {
    return transformMesh(mesh, v => vadd(v, delta));
  }

  function scaleMesh(mesh, factor) {
    return transformMesh(mesh, v => vmul(v, factor));
  }

  function edgesForView(mesh, view, includeSmooth = true) {
    const topo = ensureTopology(mesh);
    if (!topo) return [];
    const out = [];
    for (const e of topo.edges) {
      if (!e.smooth) {
        out.push({ edge: e, silhouette: false });
      } else if (includeSmooth && e.groups.length === 2) {
        const d1 = vdot(e.groups[0].n, view.dir);
        const d2 = vdot(e.groups[1].n, view.dir);
        if (d1 * d2 < 0) out.push({ edge: e, silhouette: true });
      }
    }
    return out;
  }

  function projectPoint(p, view) {
    return [vdot(p, view.u), vdot(p, view.v), vdot(p, view.depth)];
  }

  function pickRay(mesh, origin, dir) {
    const topo = ensureTopology(mesh);
    let best = Infinity, bestPoint = null, bestGroup = null;
    for (const g of topo.groups) {
      for (const tri of triangulateGroup(g)) {
        const hit = rayTriangle(origin, dir, tri[0], tri[1], tri[2]);
        if (hit && hit.t > 1e-5 && hit.t < best) {
          best = hit.t; bestPoint = hit.point; bestGroup = g;
        }
      }
    }
    return bestPoint ? { point: bestPoint, distance: best, group: bestGroup } : null;
  }

  function triangulateGroup(group) {
    const out = [];
    for (const poly of group.polygons) {
      const v = poly.vertices;
      for (let i = 1; i < v.length - 1; i++) out.push([v[0], v[i], v[i + 1]]);
    }
    return out;
  }

  function rayTriangle(origin, dir, a, b, c) {
    const e1 = vsub(b, a), e2 = vsub(c, a);
    const p = vcross(dir, e2);
    const det = vdot(e1, p);
    if (Math.abs(det) < 1e-10) return null;
    const inv = 1 / det;
    const tvec = vsub(origin, a);
    const u = vdot(tvec, p) * inv;
    if (u < -1e-7 || u > 1 + 1e-7) return null;
    const q = vcross(tvec, e1);
    const v = vdot(dir, q) * inv;
    if (v < -1e-7 || u + v > 1 + 1e-7) return null;
    const t = vdot(e2, q) * inv;
    if (t <= 1e-7) return null;
    return { t, point: vadd(origin, vmul(dir, t)) };
  }

  DG.mesh = {
    makePolygon, polygonNormal, polygonCentroid, polygonPerimeter, polygonArea3D,
    meshFromPolygons, recomputeBounds, meshSignedVolume, meshCentroid, meshSurfaceArea,
    cleanMesh, groupCoplanarFaces, buildTopology, ensureTopology, edgesForView,
    projectPoint, pickRay, triangulateGroup, rayTriangle, cleanPoints,
    cloneMesh, transformMesh, translateMesh, scaleMesh, refreshPolygon,
    qkey, ekey
  };
})(window);
