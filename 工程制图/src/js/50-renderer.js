/* ============================================================
   Canvas 2D stage renderer
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const M = DG.mesh;
  const HLR = DG.hlr;
  const CSG = DG.csg;
  const { clamp, vdot, vsub, vadd, vmul, vdist, rgba, shadeColor, mixColor } = U;

  const PLANE_COLORS = { front: '#6ea8e8', top: '#dfb264', left: '#63c7b9' };
  const BODY_COLOR = '#d89a61';
  const CUT_COLOR = '#66b6aa';

  function distToSegment2D(px, py, ax, ay, bx, by) {
    const dx = bx - ax, dy = by - ay;
    const l2 = dx * dx + dy * dy;
    if (l2 < 1e-9) return Math.hypot(px - ax, py - ay);
    let t = ((px - ax) * dx + (py - ay) * dy) / l2;
    t = clamp(t, 0, 1);
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  }

  function StageRenderer(canvas, camera) {
    this.canvas = canvas;
    this.camera = camera;
    this.ctx = canvas.getContext('2d');
    this.dpr = 1;
    this.width = 1;
    this.height = 1;
    this.mesh = null;
    this.views = null;
    this.options = {
      planes: true, rays: true, cutPreview: true,
      planePreview: null, notchPreview: null, borePreview: null,
      highlightEdge: null, demo: null,
      lightAzimuth: 38, lightElevation: 52,
      bodyColor: BODY_COLOR
    };
    this.time = 0;
    this.planeD = 2;
    this.planeS = 3;
    this.projectionFaces = null;
    this.rayPoints = [];
    this.groupCache = [];
    this.lastStats = { drawnPolygons: 0 };
    this._boundResize = () => this.resize();
    this.resizeObserver = new ResizeObserver(this._boundResize);
    this.resizeObserver.observe(canvas.parentElement || canvas);
    window.addEventListener('resize', this._boundResize);
    this.resize();
  }

  StageRenderer.prototype.resize = function () {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width));
    const h = Math.max(1, Math.floor(rect.height));
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    if (w === this.width && h === this.height && dpr === this.dpr) return;
    this.width = w; this.height = h; this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.camera.setViewport(w, h);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };

  StageRenderer.prototype.setMesh = function (mesh, frameCamera) {
    this.mesh = mesh;
    this.groupCache = [];
    if (!mesh) { this.views = null; return; }
    const b = mesh.bounds;
    const maxDim = Math.max(b.size[0], b.size[1], b.size[2], 1);
    this.planeD = Math.max(1.0, maxDim * 0.9);
    this.planeS = Math.max(2.0, maxDim * 1.38);
    this.rayPoints = this.pickRayPoints(mesh, 7);
    this.projectionFaces = {};
    for (const view of HLR.VIEW_LIST) {
      this.projectionFaces[view.id] = mesh.polygons.map(poly =>
        poly.vertices.map(p => HLR.projectPoint(p, view))
      );
    }
    if (frameCamera) this.camera.frame(mesh, false);
    else {
      this.camera.target = mesh.bounds.center.slice();
      this.camera.dirty = true;
    }
    this.buildGroupCache();
  };

  StageRenderer.prototype.setViews = function (views) {
    this.views = views;
  };

  StageRenderer.prototype.setOptions = function (opts) {
    Object.assign(this.options, opts || {});
  };

  StageRenderer.prototype.buildGroupCache = function () {
    if (!this.mesh) return;
    const topo = M.ensureTopology(this.mesh);
    const groups = topo.groups;
    this.groupCache = groups.map(g => {
      const centroid = [0, 0, 0];
      let count = 0;
      for (const poly of g.polygons) {
        const p = M.polygonCentroid(poly);
        centroid[0] += p[0]; centroid[1] += p[1]; centroid[2] += p[2];
        count++;
      }
      if (count) centroid[0] /= count, centroid[1] /= count, centroid[2] /= count;
      return { group: g, centroid, polygons: g.polygons, mat: g.material || 'body' };
    });
  };

  StageRenderer.prototype.pickRayPoints = function (mesh, n) {
    const seen = new Set();
    const pts = [];
    for (const poly of mesh.polygons) {
      for (const p of poly.vertices) {
        const k = M.qkey(p);
        if (!seen.has(k)) { seen.add(k); pts.push(p); }
      }
    }
    if (pts.length <= n) return pts;
    const axes = [0, 1, 2];
    const chosen = [];
    for (const ax of axes) {
      let min = null, max = null;
      for (const p of pts) {
        if (!min || p[ax] < min[ax]) min = p;
        if (!max || p[ax] > max[ax]) max = p;
      }
      if (min && !chosen.includes(min)) chosen.push(min);
      if (max && !chosen.includes(max)) chosen.push(max);
    }
    // add a few evenly spaced vertices for the remaining slots
    let i = 0;
    while (chosen.length < n && i < pts.length) {
      if (!chosen.includes(pts[i])) chosen.push(pts[i]);
      i += Math.max(1, Math.floor(pts.length / Math.max(1, n)));
    }
    return chosen.slice(0, n);
  };

  StageRenderer.prototype.getPlaneCorners = function (viewId) {
    const S = this.planeS * 0.5;
    const D = this.planeD;
    if (viewId === 'front') {
      return [[-S, -S, -D], [S, -S, -D], [S, S, -D], [-S, S, -D]];
    }
    if (viewId === 'top') {
      return [[-S, -D, -S], [S, -D, -S], [S, -D, S], [-S, -D, S]];
    }
    return [[D, -S, -S], [D, -S, S], [D, S, S], [D, S, -S]];
  };

  StageRenderer.prototype.mapViewToPlane = function (viewId, p) {
    const D = this.planeD;
    if (viewId === 'front') return [p[0], -p[1], -D];
    if (viewId === 'top') return [p[0], -D, p[1]];
    return [D, -p[1], p[0]];
  };

  StageRenderer.prototype.drawBackground = function (ctx) {
    const w = this.width, h = this.height;
    const g = ctx.createLinearGradient(0, 0, w, h);
    g.addColorStop(0, '#112338');
    g.addColorStop(0.55, '#0b1826');
    g.addColorStop(1, '#08121d');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, w, h);
    const rad = ctx.createRadialGradient(w * 0.42, h * 0.3, 20, w * 0.42, h * 0.3, Math.max(w, h) * 0.8);
    rad.addColorStop(0, 'rgba(60,110,155,.22)');
    rad.addColorStop(0.55, 'rgba(30,65,95,.06)');
    rad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rad;
    ctx.fillRect(0, 0, w, h);

    // faint screen-space grid
    const step = 38;
    ctx.save();
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += step) {
      ctx.strokeStyle = 'rgba(163,198,228,.028)';
      ctx.beginPath(); ctx.moveTo(x + .5, 0); ctx.lineTo(x + .5, h); ctx.stroke();
    }
    for (let y = 0; y <= h; y += step) {
      ctx.strokeStyle = 'rgba(163,198,228,.028)';
      ctx.beginPath(); ctx.moveTo(0, y + .5); ctx.lineTo(w, y + .5); ctx.stroke();
    }
    ctx.restore();

    // vignette
    const vig = ctx.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.2, w / 2, h / 2, Math.max(w, h) * 0.75);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(0,0,0,.28)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  };

  StageRenderer.prototype.render = function (dt) {
    if (!this.ctx) return;
    this.resize();
    const ctx = this.ctx;
    const cam = this.camera;
    this.time += Math.min(dt || 0.016, 0.05);
    cam.update(Math.min(dt || 0.016, 0.05));
    this.drawBackground(ctx);

    if (!this.mesh || !this.views) {
      ctx.fillStyle = 'rgba(220,235,246,.35)';
      ctx.font = '12px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('正在准备立体模型…', this.width / 2, this.height / 2);
      return;
    }

    const planeOrder = this.orderPlanes();
    if (this.options.planes) {
      for (const id of planeOrder) this.drawProjectionPlane(ctx, id);
      for (const id of planeOrder) this.drawProjectionShadow(ctx, id);
      for (const id of planeOrder) this.drawProjectionLinework(ctx, id);
      if (this.options.rays) this.drawRays(ctx);
    }

    this.drawObject(ctx);

    if (this.options.planePreview) this.drawCutPlanePreview(ctx);
    if (this.options.notchPreview) this.drawNotchPreview(ctx);
    if (this.options.borePreview) this.drawBorePreview(ctx);
    if (this.options.highlightEdge != null) this.drawHighlight(ctx, this.options.highlightEdge);
    this.drawAxisGizmo(ctx);
  };

  StageRenderer.prototype.orderPlanes = function () {
    const cam = this.camera;
    const items = HLR.VIEW_LIST.map(v => {
      const c = this.getPlaneCorners(v.id);
      const center = vmul(vadd(vadd(c[0], c[1]), vadd(c[2], c[3])), 0.25);
      const p = cam.project(center);
      return { id: v.id, depth: p ? p.depth : 0 };
    });
    items.sort((a, b) => b.depth - a.depth);
    return items.map(i => i.id);
  };

  StageRenderer.prototype.viewAlpha = function (viewId) {
    const demo = this.options.demo;
    if (!demo) return 1;
    return demo.view === viewId ? 1 : 0.22;
  };

  StageRenderer.prototype.drawProjectionPlane = function (ctx, viewId) {
    const cam = this.camera;
    const corners = this.getPlaneCorners(viewId);
    const proj = corners.map(p => cam.project(p));
    if (proj.some(p => !p)) return;
    const color = PLANE_COLORS[viewId];
    const alpha = this.viewAlpha(viewId);
    const isFocus = !this.options.demo || this.options.demo.view === viewId;

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(proj[0].x, proj[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(proj[i].x, proj[i].y);
    ctx.closePath();
    const g = ctx.createLinearGradient(proj[0].x, proj[0].y, proj[2].x, proj[2].y);
    g.addColorStop(0, rgba(color, 0.085 * alpha));
    g.addColorStop(1, rgba(color, 0.028 * alpha));
    ctx.fillStyle = g;
    ctx.fill();

    // grid
    const S = this.planeS;
    const D = this.planeD;
    const n = 6;
    ctx.lineWidth = 0.7;
    ctx.strokeStyle = rgba(color, 0.075 * alpha);
    for (let i = 1; i < n; i++) {
      const t = -S / 2 + S * i / n;
      let a, b;
      if (viewId === 'front') { a = [t, -S / 2, -D]; b = [t, S / 2, -D]; }
      else if (viewId === 'top') { a = [t, -D, -S / 2]; b = [t, -D, S / 2]; }
      else { a = [D, -S / 2, t]; b = [D, S / 2, t]; }
      const pa = cam.project(a), pb = cam.project(b);
      if (pa && pb) { ctx.beginPath(); ctx.moveTo(pa.x, pa.y); ctx.lineTo(pb.x, pb.y); ctx.stroke(); }

      if (viewId === 'front') { a = [-S / 2, t, -D]; b = [S / 2, t, -D]; }
      else if (viewId === 'top') { a = [-S / 2, -D, t]; b = [S / 2, -D, t]; }
      else { a = [D, t, -S / 2]; b = [D, t, S / 2]; }
      const pa2 = cam.project(a), pb2 = cam.project(b);
      if (pa2 && pb2) { ctx.beginPath(); ctx.moveTo(pa2.x, pa2.y); ctx.lineTo(pb2.x, pb2.y); ctx.stroke(); }
    }

    // border
    ctx.beginPath();
    ctx.moveTo(proj[0].x, proj[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(proj[i].x, proj[i].y);
    ctx.closePath();
    ctx.strokeStyle = rgba(color, (isFocus ? 0.4 : 0.16) * alpha);
    ctx.lineWidth = isFocus ? 1.0 : 0.8;
    ctx.stroke();

    // corner ticks
    for (const p of proj) {
      ctx.fillStyle = rgba(color, 0.55 * alpha);
      ctx.beginPath(); ctx.arc(p.x, p.y, 1.6, 0, Math.PI * 2); ctx.fill();
    }

    // label
    const labelPoint = viewId === 'front' ? [-S / 2 + 0.18, S / 2 - 0.18, -D]
      : viewId === 'top' ? [-S / 2 + 0.18, -D, S / 2 - 0.18]
        : [D, S / 2 - 0.18, -S / 2 + 0.18];
    const lp = cam.project(labelPoint);
    if (lp) {
      const label = viewId === 'front' ? 'V · 主视图' : viewId === 'top' ? 'H · 俯视图' : 'W · 左视图';
      ctx.font = '9px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = rgba(color, 0.78 * alpha);
      ctx.fillText(label, lp.x + 5, lp.y);
    }
    ctx.restore();
  };

  StageRenderer.prototype.drawProjectionShadow = function (ctx, viewId) {
    if (!this.projectionFaces) return;
    const cam = this.camera;
    const color = PLANE_COLORS[viewId];
    const alpha = this.viewAlpha(viewId) * 0.055;
    const polys = this.projectionFaces[viewId];
    ctx.save();
    for (const poly of polys) {
      const p0 = cam.project(this.mapViewToPlane(viewId, poly[0]));
      if (!p0) continue;
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      let ok = true;
      for (let i = 1; i < poly.length; i++) {
        const p = cam.project(this.mapViewToPlane(viewId, poly[i]));
        if (!p) { ok = false; break; }
        ctx.lineTo(p.x, p.y);
      }
      if (!ok) continue;
      ctx.closePath();
      ctx.fillStyle = rgba(color, alpha);
      ctx.fill();
    }
    ctx.restore();
  };

  StageRenderer.prototype.drawProjectionLinework = function (ctx, viewId) {
    const viewData = this.views[viewId];
    if (!viewData) return;
    const cam = this.camera;
    const color = PLANE_COLORS[viewId];
    const alpha = this.viewAlpha(viewId);
    const demo = this.options.demo;
    const progress = demo && demo.view === viewId ? clamp(demo.progress == null ? 1 : demo.progress, 0, 1) : 1;
    if (progress <= 0) return;
    ctx.save();
    ctx.lineCap = 'round';
    for (const seg of viewData.segments) {
      if (seg.hidden && seg.silhouette) continue;
      const a = cam.project(this.mapViewToPlane(viewId, seg.a));
      const b = cam.project(this.mapViewToPlane(viewId, seg.b));
      if (!a || !b) continue;
      const local = (seg.t0 + seg.t1) * 0.5;
      if (local > progress + 0.08 && demo && demo.view === viewId) continue;
      if (seg.hidden) {
        ctx.strokeStyle = rgba(color, 0.26 * alpha);
        ctx.lineWidth = 0.65;
        ctx.setLineDash([2.4, 3.2]);
      } else {
        ctx.strokeStyle = rgba(mixColor(color, '#ffffff', 0.22), 0.8 * alpha);
        ctx.lineWidth = 1.0;
        ctx.setLineDash([]);
      }
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
    }
    ctx.restore();
  };

  StageRenderer.prototype.drawRays = function (ctx) {
    const cam = this.camera;
    const demo = this.options.demo;
    const alpha = demo ? 0.68 : 0.4;
    const pulse = 0.65 + 0.35 * Math.sin(this.time * 2.2);
    ctx.save();
    ctx.lineWidth = 0.75;
    for (const view of HLR.VIEW_LIST) {
      if (demo && demo.view !== view.id) continue;
      const color = PLANE_COLORS[view.id];
      const points = this.rayPoints.slice(0, demo ? 7 : 5);
      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const q2 = HLR.projectPoint(p, view);
        const target = this.mapViewToPlane(view.id, [q2[0], q2[1]]);
        const a = cam.project(p), b = cam.project(target);
        if (!a || !b) continue;
        const localAlpha = alpha * (demo ? (0.55 + 0.45 * Math.sin(this.time * 1.8 + i * 0.6)) : pulse);
        ctx.strokeStyle = rgba(color, localAlpha);
        ctx.setLineDash([2, 4]);
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = rgba(color, localAlpha * 1.3);
        ctx.beginPath(); ctx.arc(b.x, b.y, 1.5, 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.restore();
  };

  StageRenderer.prototype.lightDir = function () {
    const az = this.options.lightAzimuth * U.DEG;
    const el = this.options.lightElevation * U.DEG;
    return U.vnorm([Math.cos(el) * Math.sin(az), Math.sin(el), Math.cos(el) * Math.cos(az)]);
  };

  StageRenderer.prototype.faceColor = function (poly, mat) {
    const key = this.lightDir();
    const fill = U.vnorm([-0.5, 0.25, -0.55]);
    const diff = Math.max(0, vdot(poly.plane.n, key));
    const fillDiff = Math.max(0, vdot(poly.plane.n, fill));
    const ambient = 0.4;
    const intensity = ambient + diff * 0.72 + fillDiff * 0.16;
    const base = mat === 'cut' ? CUT_COLOR : (this.options.bodyColor || BODY_COLOR);
    return shadeColor(base, intensity, 0.02);
  };

  StageRenderer.prototype.drawSmoothSphere = function (ctx) {
    const mesh = this.mesh;
    if (!mesh || mesh.primitiveId !== 'sphere' || (mesh.cutCount || 0) > 0) return false;
    const b = mesh.bounds;
    const sphereR = Math.max(0.01, Math.min(b.size[0], b.size[1], b.size[2]) * 0.5);
    const c = this.camera.project(b.center);
    const edge = this.camera.project([
      b.center[0] + this.camera.right[0] * sphereR,
      b.center[1] + this.camera.right[1] * sphereR,
      b.center[2] + this.camera.right[2] * sphereR
    ]);
    if (!c || !edge) return false;
    const r = Math.hypot(edge.x - c.x, edge.y - c.y);
    if (r < 2) return false;
    const light = this.lightDir();
    let lx = vdot(light, this.camera.right);
    let ly = -vdot(light, this.camera.up);
    const ll = Math.hypot(lx, ly) || 1;
    lx /= ll; ly /= ll;
    const hx = c.x + lx * r * 0.38;
    const hy = c.y + ly * r * 0.38;
    ctx.save();
    ctx.beginPath();
    ctx.arc(c.x, c.y, r, 0, Math.PI * 2);
    ctx.closePath();
    const body = this.options.bodyColor || BODY_COLOR;
    const g = ctx.createRadialGradient(hx, hy, r * 0.04, c.x, c.y, r * 1.06);
    g.addColorStop(0, shadeColor(body, 1.22, 0.035));
    g.addColorStop(0.28, shadeColor(body, 1.04, 0.015));
    g.addColorStop(0.62, shadeColor(body, 0.82, 0));
    g.addColorStop(0.88, shadeColor(body, 0.55, 0));
    g.addColorStop(1, shadeColor(body, 0.33, 0));
    ctx.fillStyle = g;
    ctx.fill();
    // specular sheen
    const spec = ctx.createRadialGradient(hx, hy, 0, hx, hy, r * 0.3);
    spec.addColorStop(0, 'rgba(255,243,219,.32)');
    spec.addColorStop(1, 'rgba(255,243,219,0)');
    ctx.fillStyle = spec;
    ctx.fill();
    // soft rim
    ctx.beginPath();
    ctx.arc(c.x, c.y, r - 0.4, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(42,28,16,.22)';
    ctx.lineWidth = 1.1;
    ctx.stroke();
    ctx.restore();
    this.lastStats.drawnPolygons = 1;
    return true;
  };

  StageRenderer.prototype.drawObject = function (ctx) {
    const cam = this.camera;
    const mesh = this.mesh;
    const eye = cam.eye;
    const groups = this.groupCache;
    if (!groups.length) return;
    if (this.drawSmoothSphere(ctx)) return;

    const items = [];
    for (const rec of groups) {
      const p = cam.project(rec.centroid);
      if (!p) continue;
      const facing = vdot(rec.group.n, vsub(eye, rec.centroid));
      if (facing <= 0) continue;
      items.push({ rec, depth: p.depth, facing });
    }
    items.sort((a, b) => b.depth - a.depth);

    let drawn = 0;
    for (const item of items) {
      const rec = item.rec;
      const g = rec.group;
      const vs = g.polygons;
      const screenPolys = [];
      let any = false;
      for (const poly of vs) {
        if (vdot(poly.plane.n, vsub(eye, M.polygonCentroid(poly))) <= 0) continue;
        const pts = [];
        let ok = true;
        for (const v of poly.vertices) {
          const p = cam.project(v);
          if (!p) { ok = false; break; }
          pts.push(p);
        }
        if (!ok || pts.length < 3) continue;
        screenPolys.push({ pts, poly });
        any = true;
      }
      if (!any) continue;

      ctx.beginPath();
      for (const sp of screenPolys) {
        const pts = sp.pts;
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
        ctx.closePath();
      }
      const basePoly = screenPolys[0].poly;
      const fill = this.faceColor(basePoly, rec.mat);
      ctx.fillStyle = fill;
      ctx.fill();
      // seal antialias seams
      ctx.strokeStyle = fill;
      ctx.lineWidth = 0.8;
      ctx.stroke();
      drawn += screenPolys.length;

      // group outline
      if (!this.mesh.photoComplex) {
        ctx.save();
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        const cut = rec.mat === 'cut';
        ctx.strokeStyle = cut ? 'rgba(20,62,57,.55)' : 'rgba(14,22,30,.7)';
        ctx.lineWidth = cut ? 1.05 : 1.15;
        const edgeIds = g.edgeIds || [];
        for (const eid of edgeIds) {
          const e = this.mesh.topology.edges[eid];
          if (!e || e.smooth) continue;
          if (e.mat === 'cut' && rec.mat !== 'cut') continue;
          const a = cam.project(e.a), b = cam.project(e.b);
          if (!a || !b) continue;
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        }
        ctx.restore();
      }
    }

    ctx.save();
    ctx.lineCap = 'round';
    if (this.mesh.photoComplex) {
      // Use the projected outline instead of thousands of pixel-facet edges.
      const pts = [];
      for (const poly of this.mesh.polygons) {
        for (const v of poly.vertices) {
          const p = cam.project(v);
          if (p) pts.push([p.x, p.y]);
        }
      }
      const hull = U.convexHull2D(pts);
      if (hull.length >= 3) {
        ctx.strokeStyle = 'rgba(16,26,35,.72)';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(hull[0][0], hull[0][1]);
        for (let i = 1; i < hull.length; i++) ctx.lineTo(hull[i][0], hull[i][1]);
        ctx.closePath();
        ctx.stroke();
      }
    } else {
      // smooth silhouettes
      ctx.strokeStyle = 'rgba(16,26,35,.68)';
      ctx.lineWidth = 1.15;
      for (const e of this.mesh.topology.edges) {
        if (!e.smooth || e.groups.length !== 2 || e.mat === 'cut') continue;
        const d1 = vdot(e.groups[0].n, vsub(eye, e.a));
        const d2 = vdot(e.groups[1].n, vsub(eye, e.a));
        if (d1 * d2 > 0) continue;
        const a = cam.project(e.a), b = cam.project(e.b);
        if (!a || !b) continue;
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      }
    }
    ctx.restore();
    this.lastStats.drawnPolygons = drawn;
  };

  StageRenderer.prototype.drawCutPlanePreview = function (ctx) {
    const preview = this.options.planePreview;
    if (!preview) return;
    const cam = this.camera;
    const cp = preview;
    const S = this.planeS * 0.4;
    const p0 = cp.point, u = cp.u, v = cp.v;
    const corners = [
      vadd(p0, vadd(vmul(u, -S), vmul(v, -S))),
      vadd(p0, vadd(vmul(u, S), vmul(v, -S))),
      vadd(p0, vadd(vmul(u, S), vmul(v, S))),
      vadd(p0, vadd(vmul(u, -S), vmul(v, S)))
    ];
    const proj = corners.map(p => cam.project(p));
    if (proj.some(p => !p)) return;
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(proj[0].x, proj[0].y);
    for (let i = 1; i < 4; i++) ctx.lineTo(proj[i].x, proj[i].y);
    ctx.closePath();
    const g = ctx.createLinearGradient(proj[0].x, proj[0].y, proj[2].x, proj[2].y);
    g.addColorStop(0, 'rgba(223,99,60,.085)');
    g.addColorStop(1, 'rgba(223,99,60,.025)');
    ctx.fillStyle = g;
    ctx.fill();
    // hatch
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(239,136,102,.13)';
    ctx.lineWidth = 0.7;
    const minX = Math.min(...proj.map(p => p.x)), maxX = Math.max(...proj.map(p => p.x));
    const minY = Math.min(...proj.map(p => p.y)), maxY = Math.max(...proj.map(p => p.y));
    for (let x = minX - (maxY - minY); x < maxX; x += 11) {
      ctx.beginPath(); ctx.moveTo(x, maxY); ctx.lineTo(x + (maxY - minY), minY); ctx.stroke();
    }
    ctx.restore();
    ctx.strokeStyle = 'rgba(245,154,122,.68)';
    ctx.lineWidth = 1.15;
    ctx.setLineDash([5, 4]);
    ctx.stroke();
    ctx.setLineDash([]);

    const thickness = Number(cp.thickness) || 0;
    if (thickness > 0.001) {
      const sign = cp.keepSide === 'negative' ? 1 : -1;
      const off = vmul(cp.normal, sign * thickness);
      const corners2 = corners.map(p => vadd(p, off));
      const proj2 = corners2.map(p => cam.project(p));
      if (proj2.every(Boolean)) {
        ctx.strokeStyle = 'rgba(245,154,122,.45)';
        ctx.lineWidth = 0.9;
        ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(proj2[0].x, proj2[0].y);
        for (let i = 1; i < 4; i++) ctx.lineTo(proj2[i].x, proj2[i].y);
        ctx.closePath(); ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeStyle = 'rgba(245,154,122,.32)';
        for (let i = 0; i < 4; i++) {
          ctx.beginPath(); ctx.moveTo(proj[i].x, proj[i].y); ctx.lineTo(proj2[i].x, proj2[i].y); ctx.stroke();
        }
      }
    }

    // normal arrow / depth indicator
    const arrowLen = thickness > 0.001 ? thickness : 0.25;
    const sign = cp.keepSide === 'negative' ? 1 : -1;
    const c = vadd(p0, vmul(cp.normal, sign * arrowLen));
    const a = cam.project(p0), b = cam.project(c);
    if (a && b) {
      ctx.strokeStyle = 'rgba(255,183,158,.9)';
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
      const ang = Math.atan2(b.y - a.y, b.x - a.x);
      ctx.beginPath();
      ctx.moveTo(b.x, b.y);
      ctx.lineTo(b.x - 5 * Math.cos(ang - 0.42), b.y - 5 * Math.sin(ang - 0.42));
      ctx.lineTo(b.x - 5 * Math.cos(ang + 0.42), b.y - 5 * Math.sin(ang + 0.42));
      ctx.closePath();
      ctx.fillStyle = 'rgba(255,183,158,.9)';
      ctx.fill();
    }
    ctx.font = '9px "Microsoft YaHei", sans-serif';
    ctx.fillStyle = 'rgba(255,190,168,.9)';
    ctx.fillText(thickness > 0.001 ? `定深切 · 深 ${thickness.toFixed(2)}` : '截平面', proj[0].x + 6, proj[0].y + 12);
    ctx.restore();
  };

  StageRenderer.prototype.drawBorePreview = function (ctx) {
    const n = this.options.borePreview;
    if (!n) return;
    const cam = this.camera;
    const normal = U.vnorm(n.normal);
    const [u, v] = CSG.orthonormalBasis(normal);
    const depth = Math.max(0.02, n.depth);
    const r = Math.max(0.02, n.radius);
    const center = U.vadd(n.point, U.vmul(normal, 0.015));
    const bottom = U.vsub(center, U.vmul(normal, depth));
    const circle = (c) => {
      const pts = [];
      for (let i = 0; i <= 40; i++) {
        const a = Math.PI * 2 * i / 40;
        pts.push(U.vadd(c, U.vadd(U.vmul(u, Math.cos(a) * r), U.vmul(v, Math.sin(a) * r))));
      }
      return pts;
    };
    ctx.save();
    ctx.strokeStyle = 'rgba(107, 222, 212, .88)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    for (const c of [center, bottom]) {
      const first = cam.project(circle(c)[0]);
      if (!first) continue;
      ctx.beginPath(); ctx.moveTo(first.x, first.y);
      for (const p of circle(c).slice(1)) {
        const q = cam.project(p);
        if (q) ctx.lineTo(q.x, q.y);
      }
      ctx.stroke();
    }
    for (let i = 0; i < 8; i++) {
      const a = Math.PI * 2 * i / 8;
      const off = U.vadd(U.vmul(u, Math.cos(a) * r), U.vmul(v, Math.sin(a) * r));
      const a1 = cam.project(U.vadd(center, off));
      const a2 = cam.project(U.vadd(bottom, off));
      if (a1 && a2) {
        ctx.beginPath(); ctx.moveTo(a1.x, a1.y); ctx.lineTo(a2.x, a2.y); ctx.stroke();
      }
    }
    ctx.setLineDash([]);
    const c2 = cam.project(center);
    if (c2) {
      ctx.fillStyle = 'rgba(130,240,228,.95)';
      ctx.beginPath(); ctx.arc(c2.x, c2.y, 2.2, 0, Math.PI * 2); ctx.fill();
      ctx.font = '9px "Microsoft YaHei", sans-serif';
      ctx.fillStyle = 'rgba(155,244,233,.9)';
      ctx.fillText(`孔 r=${r.toFixed(2)}`, c2.x + 7, c2.y - 7);
    }
    ctx.restore();
  };

  StageRenderer.prototype.drawNotchPreview = function (ctx) {
    const n = this.options.notchPreview;
    if (!n) return;
    const cam = this.camera;
    const cutter = CSG.notchCutter(n.point, n.normal, n.width, n.height, n.depth);
    const mesh = cutter.mesh;
    ctx.save();
    ctx.strokeStyle = 'rgba(110,225,209,.85)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 3]);
    for (const poly of mesh.polygons) {
      const pts = poly.vertices.map(p => cam.project(p));
      if (pts.some(p => !p)) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const c = cam.project(n.point);
    if (c) {
      ctx.strokeStyle = 'rgba(140,245,229,.95)';
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.arc(c.x, c.y, 5.5, 0, Math.PI * 2); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c.x - 9, c.y); ctx.lineTo(c.x + 9, c.y); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(c.x, c.y - 9); ctx.lineTo(c.x, c.y + 9); ctx.stroke();
    }
    ctx.restore();
  };

  StageRenderer.prototype.drawHighlight = function (ctx, edgeId) {
    if (!this.mesh || !this.mesh.topology) return;
    const e = this.mesh.topology.edges[edgeId];
    if (!e) return;
    const a = this.camera.project(e.a), b = this.camera.project(e.b);
    if (!a || !b) return;
    ctx.save();
    ctx.lineCap = 'round';
    ctx.strokeStyle = 'rgba(255,181,126,.18)';
    ctx.lineWidth = 8;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.strokeStyle = 'rgba(255,198,146,.95)';
    ctx.lineWidth = 2.1;
    ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
    ctx.restore();
  };

  StageRenderer.prototype.drawAxisGizmo = function (ctx) {
    const w = this.width, h = this.height;
    const cx = w - 46, cy = 94;
    const cam = this.camera;
    const axes = [
      { v: [1, 0, 0], c: '#ef7c64', label: 'X' },
      { v: [0, 1, 0], c: '#77c69e', label: 'Y' },
      { v: [0, 0, 1], c: '#72a7e8', label: 'Z' }
    ];
    ctx.save();
    ctx.lineWidth = 1.25;
    ctx.font = '8px "Cascadia Mono", monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    for (const ax of axes) {
      const sx = vdot(ax.v, cam.right), sy = -vdot(ax.v, cam.up);
      const x = cx + sx * 24, y = cy + sy * 24;
      ctx.strokeStyle = rgba(ax.c, 0.75);
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(x, y); ctx.stroke();
      ctx.fillStyle = rgba(ax.c, 0.95);
      ctx.beginPath(); ctx.arc(x, y, 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = rgba(ax.c, 0.85);
      ctx.fillText(ax.label, x + (x - cx) * 0.25, y + (y - cy) * 0.25);
    }
    ctx.restore();
  };

  StageRenderer.prototype.pick = function (sx, sy) {
    if (!this.mesh) return null;
    const ray = this.camera.screenRay(sx, sy);
    return M.pickRay(this.mesh, ray.origin, ray.dir);
  };

  StageRenderer.prototype.hitTestEdge = function (sx, sy) {
    if (!this.mesh || !this.mesh.topology) return null;
    let best = null, bestDist = 8;
    for (const e of this.mesh.topology.edges) {
      if (e.smooth) continue;
      const a = this.camera.project(e.a), b = this.camera.project(e.b);
      if (!a || !b) continue;
      const d = distToSegment2D(sx, sy, a.x, a.y, b.x, b.y);
      if (d < bestDist) { bestDist = d; best = e; }
    }
    return best;
  };

  StageRenderer.prototype.exportPNG = function () {
    return this.canvas.toDataURL('image/png');
  };

  DG.StageRenderer = StageRenderer;
})(window);
