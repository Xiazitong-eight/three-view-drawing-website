/* ============================================================
   Primitive solids and the model catalogue
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const M = DG.mesh;
  const { TAU, v3, vadd, vsub, vmul, vcross, vdot, vnorm } = U;

  function ring(n, radius, y, offset) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const a = offset + TAU * i / n;
      out.push([Math.cos(a) * radius, y, Math.sin(a) * radius]);
    }
    return out;
  }

  function ringOffset(n) {
    if (n === 4) return Math.PI / 4;
    return Math.PI / 2;
  }

  function sideRadiusFromEdge(edge, n) {
    return edge / (2 * Math.sin(Math.PI / n));
  }

  function closeMesh(polygons) {
    const mesh = M.meshFromPolygons(polygons);
    M.cleanMesh(mesh);
    if (M.meshSignedVolume(mesh) < 0) {
      for (let i = 0; i < mesh.polygons.length; i++) {
        const p = mesh.polygons[i];
        p.vertices.reverse();
        p.plane.n = U.vneg(p.plane.n);
        p.plane.w = -p.plane.w;
      }
      M.recomputeBounds(mesh);
    }
    mesh.topology = null;
    return mesh;
  }

  function prism(n, rBottom, rTop, h, sideOffset) {
    const y0 = -h / 2, y1 = h / 2;
    const off = sideOffset == null ? ringOffset(n) : sideOffset;
    const bottom = ring(n, rBottom, y0, off);
    const top = ring(n, rTop, y1, off);
    const polys = [];
    const body = { mat: 'body' };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p = M.makePolygon([bottom[i], top[i], top[j], bottom[j]], body);
      if (p) polys.push(p);
    }
    const base = M.makePolygon(bottom.slice(), body);
    if (base) polys.push(base);
    const cap = M.makePolygon(top.slice().reverse(), body);
    if (cap) polys.push(cap);
    return closeMesh(polys);
  }

  function pyramid(n, r, h, sideOffset) {
    const y0 = -h / 2, y1 = h / 2;
    const off = sideOffset == null ? ringOffset(n) : sideOffset;
    const base = ring(n, r, y0, off);
    const apex = [0, y1, 0];
    const polys = [];
    const body = { mat: 'body' };
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p = M.makePolygon([base[i], apex, base[j]], body);
      if (p) polys.push(p);
    }
    const bottom = M.makePolygon(base.slice(), body);
    if (bottom) polys.push(bottom);
    return closeMesh(polys);
  }

  function box(w, h, d) {
    const x = w / 2, y = h / 2, z = d / 2;
    const body = { mat: 'body' };
    const p = (sx, sy, sz) => [sx * x, sy * y, sz * z];
    const quads = [
      [p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)],
      [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)],
      [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)],
      [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)],
      [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)],
      [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)]
    ];
    return closeMesh(quads.map(q => M.makePolygon(q, body)).filter(Boolean));
  }

  function sphere(radius, seg = 48, rings = 24) {
    const body = { mat: 'body' };
    const pts = [];
    for (let i = 0; i <= rings; i++) {
      const phi = Math.PI * i / rings;
      const y = Math.cos(phi) * radius;
      const rr = Math.sin(phi) * radius;
      const row = [];
      for (let j = 0; j <= seg; j++) {
        const theta = TAU * j / seg;
        row.push([Math.cos(theta) * rr, y, Math.sin(theta) * rr]);
      }
      pts.push(row);
    }
    const polys = [];
    for (let i = 0; i < rings; i++) {
      for (let j = 0; j < seg; j++) {
        const a = pts[i][j], b = pts[i][j + 1], c = pts[i + 1][j + 1], d = pts[i + 1][j];
        const p = M.makePolygon([a, b, c, d], body);
        if (p) polys.push(p);
      }
    }
    return closeMesh(polys);
  }

  const CATALOG = {
    prism3: {
      id: 'prism3', name: '三棱柱', en: 'TRIANGULAR PRISM', group: 'poly',
      params: [
        { key: 'edge', label: '底面边长', min: 0.5, max: 1.8, step: 0.01, value: 1.35 },
        { key: 'height', label: '高', min: 0.6, max: 2.6, step: 0.01, value: 1.8 }
      ],
      build: p => prism(3, sideRadiusFromEdge(p.edge, 3), sideRadiusFromEdge(p.edge, 3), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 5 11 12l13 7 13-7L24 5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M11 12v14l13 7 13-7V12M24 19v14" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>'
    },
    prism4: {
      id: 'prism4', name: '四棱柱', en: 'SQUARE PRISM', group: 'poly',
      params: [
        { key: 'edge', label: '底面边长', min: 0.5, max: 1.8, step: 0.01, value: 1.25 },
        { key: 'height', label: '高', min: 0.6, max: 2.6, step: 0.01, value: 1.8 }
      ],
      build: p => prism(4, sideRadiusFromEdge(p.edge, 4), sideRadiusFromEdge(p.edge, 4), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 5 39 12 24 19 9 12 24 5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M9 12v14l15 7 15-7V12M24 19v14" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>'
    },
    box: {
      id: 'box', name: '长方体', en: 'CUBOID', group: 'poly',
      params: [
        { key: 'width', label: '长', min: 0.5, max: 2.4, step: 0.01, value: 1.7 },
        { key: 'depth', label: '宽', min: 0.4, max: 2.0, step: 0.01, value: 1.15 },
        { key: 'height', label: '高', min: 0.4, max: 2.2, step: 0.01, value: 1.35 }
      ],
      build: p => box(p.width, p.height, p.depth),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 6 40 13 24 20 8 13 24 6Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M8 13v12l16 8 16-8V13M24 20v13" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/></svg>'
    },
    prism6: {
      id: 'prism6', name: '六棱柱', en: 'HEXAGONAL PRISM', group: 'poly',
      params: [
        { key: 'edge', label: '底面边长', min: 0.4, max: 1.5, step: 0.01, value: 0.9 },
        { key: 'height', label: '高', min: 0.6, max: 2.6, step: 0.01, value: 1.8 }
      ],
      build: p => prism(6, sideRadiusFromEdge(p.edge, 6), sideRadiusFromEdge(p.edge, 6), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 5 36 10 36 20 24 25 12 20 12 10 24 5Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M12 10v12l12 6 12-6V10M24 25v12" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>'
    },
    pyramid3: {
      id: 'pyramid3', name: '三棱锥', en: 'TETRAHEDRON', group: 'poly',
      params: [
        { key: 'edge', label: '底面边长', min: 0.6, max: 2.2, step: 0.01, value: 1.55 },
        { key: 'height', label: '高', min: 0.6, max: 2.8, step: 0.01, value: 1.85 }
      ],
      build: p => pyramid(3, sideRadiusFromEdge(p.edge, 3), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 5 9 32l15-7 15 7L24 5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M9 32h30M24 5v20" stroke="currentColor" stroke-width="1.1" stroke-linejoin="round" opacity=".5"/></svg>'
    },
    pyramid4: {
      id: 'pyramid4', name: '四棱锥', en: 'SQUARE PYRAMID', group: 'poly',
      params: [
        { key: 'edge', label: '底面边长', min: 0.6, max: 2.2, step: 0.01, value: 1.5 },
        { key: 'height', label: '高', min: 0.6, max: 2.8, step: 0.01, value: 1.9 }
      ],
      build: p => pyramid(4, sideRadiusFromEdge(p.edge, 4), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 5 40 20 24 34 8 20 24 5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M24 5v15M8 20l16 14 16-14" stroke="currentColor" stroke-width="1.1" opacity=".55"/></svg>'
    },
    pyramid6: {
      id: 'pyramid6', name: '六棱锥', en: 'HEXAGONAL PYRAMID', group: 'poly',
      params: [
        { key: 'edge', label: '底面边长', min: 0.45, max: 1.6, step: 0.01, value: 0.95 },
        { key: 'height', label: '高', min: 0.6, max: 2.8, step: 0.01, value: 1.8 }
      ],
      build: p => pyramid(6, sideRadiusFromEdge(p.edge, 6), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 4 40 15 35 31 13 31 8 15 24 4Z" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/><path d="M24 4v16M8 15l16 2 16-2M13 31l11-14 11 14" stroke="currentColor" stroke-width="1" opacity=".5"/></svg>'
    },
    frustum4: {
      id: 'frustum4', name: '四棱台', en: 'SQUARE FRUSTUM', group: 'poly',
      params: [
        { key: 'bottomEdge', label: '下底边长', min: 0.8, max: 2.2, step: 0.01, value: 1.6 },
        { key: 'topEdge', label: '上底边长', min: 0.25, max: 1.5, step: 0.01, value: 0.8 },
        { key: 'height', label: '高', min: 0.5, max: 2.4, step: 0.01, value: 1.5 }
      ],
      build: p => prism(4, sideRadiusFromEdge(p.bottomEdge, 4), sideRadiusFromEdge(p.topEdge, 4), p.height),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 7 34 13 24 19 14 13 24 7Z" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><path d="M14 13 8 32l16 5 16-5-6-19M24 19v18" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/></svg>'
    },
    cylinder: {
      id: 'cylinder', name: '圆柱', en: 'CYLINDER', group: 'round',
      params: [
        { key: 'radius', label: '底面半径', min: 0.25, max: 1.2, step: 0.01, value: 0.72 },
        { key: 'height', label: '高', min: 0.5, max: 2.6, step: 0.01, value: 1.8 }
      ],
      build: p => prism(96, p.radius, p.radius, p.height, 0),
      icon: '<svg viewBox="0 0 48 40" fill="none"><ellipse cx="24" cy="10" rx="13" ry="5" stroke="currentColor" stroke-width="1.3"/><path d="M11 10v18c0 2.8 5.8 5 13 5s13-2.2 13-5V10" stroke="currentColor" stroke-width="1.3"/><path d="M11 28c0 2.8 5.8 5 13 5s13-2.2 13-5" stroke="currentColor" stroke-width="1" opacity=".5"/></svg>'
    },
    cone: {
      id: 'cone', name: '圆锥', en: 'CONE', group: 'round',
      params: [
        { key: 'radius', label: '底面半径', min: 0.3, max: 1.3, step: 0.01, value: 0.82 },
        { key: 'height', label: '高', min: 0.7, max: 2.8, step: 0.01, value: 1.85 }
      ],
      build: p => pyramid(96, p.radius, p.height, 0),
      icon: '<svg viewBox="0 0 48 40" fill="none"><path d="M24 5 11 30M24 5l13 25" stroke="currentColor" stroke-width="1.3"/><ellipse cx="24" cy="30" rx="13" ry="5" stroke="currentColor" stroke-width="1.3"/><path d="M11 30c0 2.8 5.8 5 13 5s13-2.2 13-5" stroke="currentColor" stroke-width="1" opacity=".5"/></svg>'
    },
    roundFrustum: {
      id: 'roundFrustum', name: '圆台', en: 'FRUSTUM', group: 'round',
      params: [
        { key: 'bottomRadius', label: '下底半径', min: 0.4, max: 1.3, step: 0.01, value: 0.85 },
        { key: 'topRadius', label: '上底半径', min: 0.15, max: 1.0, step: 0.01, value: 0.45 },
        { key: 'height', label: '高', min: 0.5, max: 2.4, step: 0.01, value: 1.5 }
      ],
      build: p => prism(96, p.bottomRadius, p.topRadius, p.height, 0),
      icon: '<svg viewBox="0 0 48 40" fill="none"><ellipse cx="24" cy="9" rx="8" ry="3.2" stroke="currentColor" stroke-width="1.3"/><path d="M16 9 10 29M32 9l6 20" stroke="currentColor" stroke-width="1.3"/><ellipse cx="24" cy="29" rx="14" ry="5" stroke="currentColor" stroke-width="1.3"/><path d="M10 29c0 2.8 6.3 5 14 5s14-2.2 14-5" stroke="currentColor" stroke-width="1" opacity=".5"/></svg>'
    },
    sphere: {
      id: 'sphere', name: '球', en: 'SPHERE', group: 'round',
      params: [
        { key: 'radius', label: '半径', min: 0.4, max: 1.4, step: 0.01, value: 0.9 }
      ],
      build: p => sphere(p.radius, 64, 32),
      icon: '<svg viewBox="0 0 48 40" fill="none"><circle cx="24" cy="20" r="14" stroke="currentColor" stroke-width="1.3"/><ellipse cx="24" cy="20" rx="14" ry="5" stroke="currentColor" stroke-width="1" opacity=".55"/><ellipse cx="24" cy="20" rx="5.5" ry="14" stroke="currentColor" stroke-width="1" opacity=".35"/></svg>'
    }
  };

  function defaultParams(id) {
    const def = CATALOG[id];
    const out = {};
    for (const p of def.params) out[p.key] = p.value;
    return out;
  }

  function build(id, params) {
    const def = CATALOG[id];
    if (!def) throw new Error('Unknown solid ' + id);
    const p = Object.assign(defaultParams(id), params || {});
    const mesh = def.build(p);
    mesh.primitiveId = id;
    mesh.params = p;
    mesh.title = def.name;
    M.recomputeBounds(mesh);
    mesh.topology = null;
    return mesh;
  }

  function allSolids() { return Object.values(CATALOG); }

  DG.primitives = { CATALOG, allSolids, defaultParams, build, prism, pyramid, box, sphere, sideRadiusFromEdge, ringOffset };
})(window);
