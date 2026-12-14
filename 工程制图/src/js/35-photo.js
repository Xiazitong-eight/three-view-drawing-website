/* ============================================================
   Photo -> 3D reconstruction helpers
   - binary mask cleanup
   - boundary tracing + simplification
   - polygon extrusion
   - visual hull: intersection of three silhouette prisms
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const M = DG.mesh;
  const CSG = DG.csg;
  const { vadd, vmul, vsub, vdot, vcross, vnorm } = U;

  function maskBounds(mask, w, h) {
    let minX = w, minY = h, maxX = -1, maxY = -1, count = 0;
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (mask[y * w + x]) {
          count++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (count === 0) return null;
    return { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1, count };
  }

  function keepLargestComponent(mask, w, h) {
    const seen = new Uint8Array(w * h);
    let best = null;
    const stack = [];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const idx = y * w + x;
        if (!mask[idx] || seen[idx]) continue;
        let count = 0;
        const pixels = [];
        stack.length = 0;
        stack.push(idx);
        seen[idx] = 1;
        while (stack.length) {
          const p = stack.pop();
          const px = p % w, py = (p / w) | 0;
          pixels.push(p);
          count++;
          const neighbors = [
            px > 0 ? p - 1 : -1, px < w - 1 ? p + 1 : -1,
            py > 0 ? p - w : -1, py < h - 1 ? p + w : -1
          ];
          for (const n of neighbors) {
            if (n >= 0 && mask[n] && !seen[n]) {
              seen[n] = 1;
              stack.push(n);
            }
          }
        }
        if (!best || count > best.count) best = { count, pixels };
      }
    }
    if (!best) return mask;
    const out = new Uint8Array(w * h);
    for (const p of best.pixels) out[p] = 1;
    return out;
  }

  function traceContour(mask, w, h) {
    const bbox = maskBounds(mask, w, h);
    if (!bbox) return null;
    const next = new Map();
    const startKey = (x, y) => x + ',' + y;
    const add = (x1, y1, x2, y2) => {
      const k = startKey(x1, y1);
      if (!next.has(k)) next.set(k, []);
      next.get(k).push([x2, y2]);
    };
    const solid = (x, y) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        if (!solid(x, y)) continue;
        if (!solid(x, y - 1)) add(x, y, x + 1, y);
        if (!solid(x + 1, y)) add(x + 1, y, x + 1, y + 1);
        if (!solid(x, y + 1)) add(x + 1, y + 1, x, y + 1);
        if (!solid(x - 1, y)) add(x, y + 1, x, y);
      }
    }
    const loops = [];
    let guard = 0;
    while (next.size && guard++ < 20000) {
      const first = next.entries().next().value;
      let [sx, sy] = first[0].split(',').map(Number);
      const start = [sx, sy];
      const pts = [];
      let cx = sx, cy = sy, safety = 0;
      while (safety++ < w * h * 8) {
        const k = startKey(cx, cy);
        const arr = next.get(k);
        if (!arr || !arr.length) break;
        const [nx, ny] = arr.pop();
        if (!arr.length) next.delete(k);
        pts.push([cx, cy]);
        cx = nx; cy = ny;
        if (cx === start[0] && cy === start[1]) break;
      }
      if (pts.length >= 4) loops.push(pts);
    }
    if (!loops.length) return null;
    loops.sort((a, b) => Math.abs(polygonArea(a)) - Math.abs(polygonArea(b)));
    let pts = loops[loops.length - 1];
    // simplify, keeping the closed polygon
    pts = simplifyClosed(pts, Math.max(0.8, Math.min(w, h) * 0.004));
    if (pts.length < 3) return null;
    // Normalize to the mask bounding box. Flipping v is done by the caller.
    const nx = pts.map(p => [(p[0] - bbox.x) / bbox.w, (p[1] - bbox.y) / bbox.h]);
    return { points: nx, bbox, raw: pts };
  }

  function polygonArea(points) {
    let a = 0;
    for (let i = 0; i < points.length; i++) {
      const p = points[i], q = points[(i + 1) % points.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a * 0.5;
  }

  function distPointSeg(p, a, b) {
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-12) return Math.hypot(p[0] - a[0], p[1] - a[1]);
    let t = ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2;
    t = U.clamp(t, 0, 1);
    return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
  }

  function simplifyOpen(points, eps) {
    if (points.length < 3) return points;
    let maxD = 0, index = 0;
    const first = points[0], last = points[points.length - 1];
    for (let i = 1; i < points.length - 1; i++) {
      const d = distPointSeg(points[i], first, last);
      if (d > maxD) { maxD = d; index = i; }
    }
    if (maxD <= eps) return [first, last];
    const left = simplifyOpen(points.slice(0, index + 1), eps);
    const right = simplifyOpen(points.slice(index), eps);
    return left.slice(0, -1).concat(right);
  }

  function simplifyClosed(points, eps) {
    if (points.length <= 3) return points;
    // rotate at the point farthest from the first to avoid cutting a closed ring
    let far = 0, best = -1;
    for (let i = 1; i < points.length; i++) {
      const d = Math.hypot(points[i][0] - points[0][0], points[i][1] - points[0][1]);
      if (d > best) { best = d; far = i; }
    }
    const a = simplifyOpen(points.slice(0, far + 1), eps);
    const b = simplifyOpen(points.slice(far).concat([points[0]]), eps);
    const out = a.concat(b.slice(1, -1));
    return out.length >= 3 ? out : points;
  }

  function triangulatePolygon(points) {
    let pts = points.map(p => [p[0], p[1]]);
    if (polygonArea(pts) < 0) pts.reverse();
    const n = pts.length;
    if (n < 3) return [];
    if (n === 3) return [[pts[0], pts[1], pts[2]]];
    const V = [];
    for (let i = 0; i < n; i++) V.push(i);
    const tris = [];
    let guard = 0;
    while (V.length > 3 && guard++ < n * n) {
      let clipped = false;
      for (let i = 0; i < V.length; i++) {
        const ia = V[(i - 1 + V.length) % V.length], ib = V[i], ic = V[(i + 1) % V.length];
        const a = pts[ia], b = pts[ib], c = pts[ic];
        const cross = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (cross <= 1e-9) continue;
        let contains = false;
        for (let j = 0; j < V.length; j++) {
          const ip = V[j];
          if (ip === ia || ip === ib || ip === ic) continue;
          if (pointInTriangle(pts[ip], a, b, c)) { contains = true; break; }
        }
        if (contains) continue;
        tris.push([a, b, c]);
        V.splice(i, 1);
        clipped = true;
        break;
      }
      if (!clipped) break;
    }
    if (V.length === 3) tris.push([pts[V[0]], pts[V[1]], pts[V[2]]]);
    return tris;
  }

  function pointInTriangle(p, a, b, c) {
    const d1 = (p[0] - b[0]) * (a[1] - b[1]) - (a[0] - b[0]) * (p[1] - b[1]);
    const d2 = (p[0] - c[0]) * (b[1] - c[1]) - (b[0] - c[0]) * (p[1] - c[1]);
    const d3 = (p[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (p[1] - a[1]);
    const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
    const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
    return !(hasNeg && hasPos);
  }

  function buildPrism(points, mapPoint, extrudeDir, depth) {
    const dir = vnorm(extrudeDir);
    const half = depth * 0.5;
    let poly = points.map(p => [p[0], p[1]]);
    if (polygonArea(poly) < 0) poly.reverse();
    const front = poly.map(p => vsub(mapPoint(p[0], p[1]), vmul(dir, half)));
    const back = poly.map(p => vadd(mapPoint(p[0], p[1]), vmul(dir, half)));
    const n = poly.length;
    const polys = [];
    const tris = triangulatePolygon(poly);
    for (const tri of tris) {
      const fi = tri.map(p => {
        const k = poly.findIndex(q => q[0] === p[0] && q[1] === p[1]);
        return k >= 0 ? front[k] : vsub(mapPoint(p[0], p[1]), vmul(dir, half));
      });
      const bi = tri.map(p => {
        const k = poly.findIndex(q => q[0] === p[0] && q[1] === p[1]);
        return k >= 0 ? back[k] : vadd(mapPoint(p[0], p[1]), vmul(dir, half));
      });
      const pf = M.makePolygon([fi[0], fi[2], fi[1]], { mat: 'body' });
      const pb = M.makePolygon([bi[0], bi[1], bi[2]], { mat: 'body' });
      if (pf) polys.push(pf);
      if (pb) polys.push(pb);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const p = M.makePolygon([front[i], front[j], back[j], back[i]], { mat: 'body' });
      if (p) polys.push(p);
    }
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

  function reconstruct(views) {
    const available = [];
    for (const id of ['front', 'top', 'left']) {
      const v = views[id];
      if (!v || v.missing || !v.mask || !v.w || !v.h) continue;
      const contour = traceContour(v.mask, v.w, v.h);
      if (!contour) continue;
      available.push({ id, contour, bbox: contour.bbox });
    }
    if (available.length < 2) throw new Error('至少需要两个视图的有效轮廓');

    const get = id => available.find(a => a.id === id);
    const f = get('front'), t = get('top'), l = get('left');
    const sH = f ? f.bbox.h : (l ? l.bbox.h : Math.max(t.bbox.w, 1));
    const scale = Math.max(8, sH / 2);
    const W = (f ? f.bbox.w / scale : null);
    const H = 2;
    const D = (t ? t.bbox.h / scale : null);
    const widths = [];
    if (f) widths.push(f.bbox.w / scale);
    if (t) widths.push(t.bbox.w / scale);
    let Wm = widths.length ? widths.reduce((a, b) => a + b, 0) / widths.length : 1.5;
    let Dm;
    if (t && l) Dm = (t.bbox.h / scale + l.bbox.w / scale) / 2;
    else if (t) Dm = t.bbox.h / scale;
    else if (l) Dm = l.bbox.w / scale;
    else Dm = 1.5;
    if (!f && l) Wm = l.bbox.w / scale;
    Wm = U.clamp(Wm, 0.35, 5);
    Dm = U.clamp(Dm, 0.35, 5);

    // A curved top contour (circle/ellipse) creates tangent planes against the
    // rectangular front/left prisms. Inset it by a hair so the tangencies do not
    // survive as flat slivers in the CSG result.
    const topInset = t && t.contour.points.length > 12 ? 0.012 : 0;
    const Wt = Wm * (1 - topInset * 2);
    const Dt = Dm * (1 - topInset * 2);
    const prisms = [];
    if (f) {
      prisms.push(buildPrism(f.contour.points,
        (u, v) => [-Wm / 2 + u * Wm, H / 2 - v * H, 0],
        [0, 0, 1], Dm + 0.03));
    }
    if (t) {
      prisms.push(buildPrism(t.contour.points,
        (u, v) => [-Wt / 2 + u * Wt, 0, -Dt / 2 + v * Dt],
        [0, 1, 0], H + 0.03));
    }
    if (l) {
      prisms.push(buildPrism(l.contour.points,
        (u, v) => [0, H / 2 - v * H, -Dm / 2 + u * Dm],
        [1, 0, 0], Wm + 0.03));
    }

    let mesh = prisms[0];
    for (let i = 1; i < prisms.length; i++) {
      const next = CSG.intersectMeshes(mesh, prisms[i]);
      if (!next.polygons.length || next.volume < 1e-5) {
        throw new Error('三个视图轮廓无法匹配，请检查视图是否框选正确');
      }
      mesh = next;
    }
    M.cleanMesh(mesh);
    const b = mesh.bounds;
    const maxDim = Math.max(b.size[0], b.size[1], b.size[2], 1e-6);
    const k = 2 / maxDim;
    const c = b.center;
    M.transformMesh(mesh, p => [ (p[0] - c[0]) * k, (p[1] - c[1]) * k, (p[2] - c[2]) * k ]);
    mesh.primitiveId = 'photo';
    mesh.title = '照片重建';
    mesh.showCenterline = false;
    // Pixel contours have small stair-step facets; keep only real corners sharp.
    mesh.smoothAngleDeg = 30;
    mesh.params = {};
    mesh.photoMeta = { W: Wm, H, D: Dm, views: available.map(a => a.id) };
    return mesh;
  }

  function autoMask(imageData, w, h, threshold, closeGap) {
    const gray = new Uint8Array(w * h);
    const line = new Uint8Array(w * h);
    const data = imageData.data;
    for (let i = 0; i < w * h; i++) {
      const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2], a = data[i * 4 + 3];
      const l = a < 30 ? 255 : (r * 0.299 + g * 0.587 + b * 0.114);
      gray[i] = l;
      line[i] = l < threshold ? 1 : 0;
    }
    // close small gaps in the outline
    let cur = line;
    for (let pass = 0; pass < closeGap; pass++) {
      const next = cur.slice();
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          if (!cur[y * w + x]) continue;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const nx = x + dx, ny = y + dy;
              if (nx >= 0 && ny >= 0 && nx < w && ny < h) next[ny * w + nx] = 1;
            }
          }
        }
      }
      cur = next;
    }
    const outside = new Uint8Array(w * h);
    const queue = [];
    const push = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return;
      const i = y * w + x;
      if (outside[i] || cur[i]) return;
      outside[i] = 1;
      queue.push(i);
    };
    for (let x = 0; x < w; x++) { push(x, 0); push(x, h - 1); }
    for (let y = 0; y < h; y++) { push(0, y); push(w - 1, y); }
    let qi = 0;
    while (qi < queue.length) {
      const p = queue[qi++];
      const x = p % w, y = (p / w) | 0;
      push(x - 1, y); push(x + 1, y); push(x, y - 1); push(x, y + 1);
    }
    // Every pixel not reachable from the border is inside the closed outline.
    let mask = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) mask[i] = outside[i] ? 0 : 1;
    if (closeGap > 0) mask = keepLargestComponent(mask, w, h);
    return { mask, gray, line: cur };
  }

  DG.photo = {
    maskBounds, keepLargestComponent, traceContour, polygonArea,
    simplifyClosed, triangulatePolygon, buildPrism, reconstruct, autoMask
  };
})(window);
