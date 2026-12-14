/* ============================================================
   BSP CSG — based on the classic constructive-solid-geometry BSP
   algorithm (Evan Wallace's csg.js, MIT), rewritten for DG.
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const M = DG.mesh;
  const { vsub, vdot, vcross, vadd, vmul, vnorm, vlerp } = U;

  const COPLANAR = 0, FRONT = 1, BACK = 2, SPANNING = 3;

  function Plane(normal, w) { this.normal = normal; this.w = w; }
  Plane.prototype.clone = function () { return new Plane(this.normal.slice(), this.w); };
  Plane.prototype.flip = function () { this.normal = U.vneg(this.normal); this.w = -this.w; };

  Plane.fromPoints = function (a, b, c) {
    const n = vnorm(vcross(vsub(b, a), vsub(c, a)));
    return new Plane(n, vdot(n, a));
  };

  Plane.prototype.splitPolygon = function (polygon, coplanarFront, coplanarBack, front, back) {
    let polygonType = 0;
    const types = [];
    const verts = polygon.vertices;
    for (let i = 0; i < verts.length; i++) {
      const t = vdot(this.normal, verts[i]) - this.w;
      const type = t < -1e-7 ? BACK : (t > 1e-7 ? FRONT : COPLANAR);
      polygonType |= type;
      types.push(type);
    }

    if (polygonType === COPLANAR) {
      (vdot(this.normal, polygon.plane.n) > 0 ? coplanarFront : coplanarBack).push(polygon);
      return;
    }
    if (polygonType === FRONT) { front.push(polygon); return; }
    if (polygonType === BACK) { back.push(polygon); return; }

    const f = [], b = [];
    for (let i = 0; i < verts.length; i++) {
      const j = (i + 1) % verts.length;
      const ti = types[i], tj = types[j];
      const vi = verts[i], vj = verts[j];
      if (ti !== BACK) f.push(vi);
      if (ti !== FRONT) b.push(ti === BACK ? vi : vi.slice());
      if ((ti | tj) === SPANNING) {
        const denom = vdot(this.normal, vsub(vj, vi));
        const t = denom === 0 ? 0 : (this.w - vdot(this.normal, vi)) / denom;
        const v = vlerp(vi, vj, t);
        f.push(v);
        b.push(v.slice());
      }
    }
    if (f.length >= 3) {
      const p = M.makePolygon(f, polygon.shared);
      if (p) front.push(p);
    }
    if (b.length >= 3) {
      const p = M.makePolygon(b, polygon.shared);
      if (p) back.push(p);
    }
  };

  function clonePolygon(poly) {
    return {
      vertices: poly.vertices.map(v => v.slice()),
      plane: { n: poly.plane.n.slice(), w: poly.plane.w },
      shared: poly.shared
    };
  }

  function flipPolygon(poly) {
    return {
      vertices: poly.vertices.slice().reverse().map(v => v.slice()),
      plane: { n: U.vneg(poly.plane.n), w: -poly.plane.w },
      shared: poly.shared
    };
  }

  function Node(polygons) {
    this.plane = null;
    this.front = null;
    this.back = null;
    this.polygons = [];
    if (polygons && polygons.length) this.build(polygons);
  }

  Node.prototype.clone = function () {
    const node = new Node();
    node.plane = this.plane && this.plane.clone();
    node.front = this.front && this.front.clone();
    node.back = this.back && this.back.clone();
    node.polygons = this.polygons.map(clonePolygon);
    return node;
  };

  Node.prototype.invert = function () {
    for (let i = 0; i < this.polygons.length; i++) this.polygons[i] = flipPolygon(this.polygons[i]);
    if (this.plane) this.plane.flip();
    if (this.front) this.front.invert();
    if (this.back) this.back.invert();
    const temp = this.front;
    this.front = this.back;
    this.back = temp;
  };

  Node.prototype.clipPolygons = function (polygons) {
    if (!this.plane) return polygons.slice();
    let front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], front, back, front, back);
    }
    if (this.front) front = this.front.clipPolygons(front);
    if (this.back) back = this.back.clipPolygons(back);
    else back = [];
    return front.concat(back);
  };

  Node.prototype.clipTo = function (bsp) {
    this.polygons = bsp.clipPolygons(this.polygons);
    if (this.front) this.front.clipTo(bsp);
    if (this.back) this.back.clipTo(bsp);
  };

  Node.prototype.allPolygons = function () {
    let polygons = this.polygons.slice();
    if (this.front) polygons = polygons.concat(this.front.allPolygons());
    if (this.back) polygons = polygons.concat(this.back.allPolygons());
    return polygons;
  };

  Node.prototype.build = function (polygons) {
    if (!polygons.length) return;
    if (!this.plane) {
      const p = polygons[0];
      this.plane = new Plane(p.plane.n.slice(), p.plane.w);
    }
    const front = [], back = [];
    for (let i = 0; i < polygons.length; i++) {
      this.plane.splitPolygon(polygons[i], this.polygons, this.polygons, front, back);
    }
    if (front.length) {
      if (!this.front) this.front = new Node();
      this.front.build(front);
    }
    if (back.length) {
      if (!this.back) this.back = new Node();
      this.back.build(back);
    }
  };

  function subtractPolygons(a, b) {
    const A = new Node(a.map(clonePolygon));
    const B = new Node(b.map(clonePolygon));
    A.invert();
    A.clipTo(B);
    B.clipTo(A);
    B.invert();
    B.clipTo(A);
    B.invert();
    A.build(B.allPolygons());
    A.invert();
    return A.allPolygons();
  }

  function subtractMesh(meshA, meshB) {
    const polys = subtractPolygons(meshA.polygons, meshB.polygons);
    const mesh = M.meshFromPolygons(polys);
    M.cleanMesh(mesh);
    return mesh;
  }

  function intersectPolygons(a, b) {
    const A = new Node(a.map(clonePolygon));
    const B = new Node(b.map(clonePolygon));
    A.invert();
    B.clipTo(A);
    B.invert();
    A.clipTo(B);
    B.clipTo(A);
    A.build(B.allPolygons());
    A.invert();
    return A.allPolygons();
  }

  function intersectMeshes(meshA, meshB) {
    const polys = intersectPolygons(meshA.polygons, meshB.polygons);
    const mesh = M.meshFromPolygons(polys);
    M.cleanMesh(mesh);
    return mesh;
  }

  /* ---------- primitive cutter builders ---------- */

  function boxMesh(center, u, v, n, w, h, d, shared) {
    u = vnorm(u); v = vnorm(v); n = vnorm(n);
    const hw = w * 0.5, hh = h * 0.5, hd = d * 0.5;
    const corner = (x, y, z) => vadd(center, vadd(vadd(vmul(u, x * hw), vmul(v, y * hh)), vmul(n, z * hd)));
    const p = (x, y, z) => corner(x, y, z);
    const quads = [
      [p(1, -1, -1), p(1, 1, -1), p(1, 1, 1), p(1, -1, 1)],
      [p(-1, -1, -1), p(-1, -1, 1), p(-1, 1, 1), p(-1, 1, -1)],
      [p(-1, 1, -1), p(-1, 1, 1), p(1, 1, 1), p(1, 1, -1)],
      [p(-1, -1, -1), p(1, -1, -1), p(1, -1, 1), p(-1, -1, 1)],
      [p(-1, -1, 1), p(1, -1, 1), p(1, 1, 1), p(-1, 1, 1)],
      [p(-1, -1, -1), p(-1, 1, -1), p(1, 1, -1), p(1, -1, -1)]
    ];
    const polys = [];
    for (const q of quads) {
      const poly = M.makePolygon(q, shared);
      if (poly) polys.push(poly);
    }
    return M.meshFromPolygons(polys);
  }

  function cylinderMesh(center, u, v, n, radius, height, shared, segments) {
    u = vnorm(u); v = vnorm(v); n = vnorm(n);
    const seg = segments || 64;
    const ring = (y) => {
      const out = [];
      for (let i = 0; i < seg; i++) {
        const a = U.TAU * i / seg;
        const lx = Math.cos(a) * radius, lz = Math.sin(a) * radius;
        out.push(vadd(center, vadd(vadd(vmul(u, lx), vmul(n, y)), vmul(v, lz))));
      }
      return out;
    };
    const b = ring(-height / 2), t = ring(height / 2);
    const polys = [];
    for (let i = 0; i < seg; i++) {
      const j = (i + 1) % seg;
      const p = M.makePolygon([b[i], t[i], t[j], b[j]], shared);
      if (p) polys.push(p);
    }
    const bottom = M.makePolygon(b.slice(), shared);
    const top = M.makePolygon(t.slice().reverse(), shared);
    if (bottom) polys.push(bottom);
    if (top) polys.push(top);
    const mesh = M.meshFromPolygons(polys);
    if (M.meshSignedVolume(mesh) < 0) {
      for (const p of mesh.polygons) {
        p.vertices.reverse();
        p.plane.n = U.vneg(p.plane.n);
        p.plane.w = -p.plane.w;
      }
      M.recomputeBounds(mesh);
    }
    return mesh;
  }

  function boreCutter(point, normal, radius, depth) {
    const n = vnorm(normal);
    const [u, v] = orthonormalBasis(n);
    const d = Math.max(0.02, depth);
    const center = vadd(point, vmul(n, -(d * 0.5 - 0.02)));
    return {
      mesh: cylinderMesh(center, u, v, n, Math.max(0.02, radius), d + 0.04, { mat: 'cut' }, 64),
      center,
      basis: { u, v, n }
    };
  }

  function orthonormalBasis(n) {
    n = vnorm(n);
    let up = Math.abs(vdot(n, [0, 1, 0])) > 0.95 ? [0, 0, 1] : [0, 1, 0];
    let u = vnorm(vcross(up, n));
    if (U.vlen(u) < 0.5) u = [1, 0, 0];
    const v = vnorm(vcross(n, u));
    return [u, v];
  }

  function makeCutPlane(center, radius, azimuthDeg, tiltDeg, offset, keepSide) {
    const az = azimuthDeg * U.DEG;
    const tilt = tiltDeg * U.DEG;
    const n = vnorm([
      Math.sin(tilt) * Math.sin(az),
      Math.cos(tilt),
      Math.sin(tilt) * Math.cos(az)
    ]);
    const p0 = vadd(center, vmul(n, offset * radius));
    const [u, v] = orthonormalBasis(n);
    const S = Math.max(radius * 8, 4);
    const cutShared = { mat: 'cut' };
    // positive side: remove the half space on the negative side of n
    const direction = keepSide === 'negative' ? 1 : -1;
    const boxCenter = vadd(p0, vmul(n, direction * S * 0.5));
    const cutter = boxMesh(boxCenter, u, v, n, S, S, S, cutShared);
    return { normal: n, point: p0, u, v, cutter, offsetUsed: offset * radius };
  }

  function applyPlaneCut(mesh, cutParams) {
    const b = mesh.bounds;
    const cp = makeCutPlane(b.center, b.radius, cutParams.azimuth, cutParams.tilt, cutParams.offset, cutParams.keepSide);
    const out = subtractMesh(mesh, cp.cutter);
    return { mesh: out, cutPlane: cp };
  }

  function notchCutter(point, normal, width, height, depth) {
    const n = vnorm(normal);
    const [u, v] = orthonormalBasis(n);
    const w = Math.max(0.01, width), h = Math.max(0.01, height), d = Math.max(0.01, depth);
    const center = vadd(point, vmul(n, -(d * 0.5 - 0.02)));
    return {
      mesh: boxMesh(center, u, v, n, w, h, d + 0.04, { mat: 'cut' }),
      basis: { u, v, n }, center
    };
  }

  function applyNotch(mesh, notch) {
    const cutter = notchCutter(notch.point, notch.normal, notch.width, notch.height, notch.depth);
    const out = subtractMesh(mesh, cutter.mesh);
    return { mesh: out, cutter: cutter.mesh, basis: cutter.basis };
  }

  DG.csg = {
    Plane, Node, subtractPolygons, subtractMesh, intersectPolygons, intersectMeshes,
    boxMesh, cylinderMesh, boreCutter, orthonormalBasis,
    makeCutPlane, applyPlaneCut, notchCutter, applyNotch
  };
})(window);
