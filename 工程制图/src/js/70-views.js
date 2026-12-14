/* ============================================================
   Three-view SVG drawing
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const HLR = DG.hlr;
  const M = DG.mesh;
  const { clamp } = U;

  const NS = 'http://www.w3.org/2000/svg';

  function ThreeViewDrawing(svg) {
    this.svg = svg;
    this.mesh = null;
    this.views = null;
    this.options = { hidden: true, guides: true, center: true, cutTint: true };
    this.layout = null;
    this.highlightEdge = null;
    this.onEdgeHover = null;
    this._bindEvents();
  }

  ThreeViewDrawing.prototype._bindEvents = function () {
    let current = null;
    this.svg.addEventListener('pointerover', (ev) => {
      const g = ev.target.closest && ev.target.closest('g.edge');
      if (!g) return;
      const id = Number(g.getAttribute('data-edge-id'));
      if (id === current) return;
      current = id;
      g.classList.add('hover');
      if (this.onEdgeHover) this.onEdgeHover(id, true);
    });
    this.svg.addEventListener('pointerout', (ev) => {
      const g = ev.target.closest && ev.target.closest('g.edge');
      if (!g) return;
      const to = ev.relatedTarget && ev.relatedTarget.closest && ev.relatedTarget.closest('g.edge');
      if (to === g) return;
      g.classList.remove('hover');
      current = null;
      if (this.onEdgeHover) this.onEdgeHover(null, false);
    });
    this.svg.addEventListener('pointerleave', () => {
      if (current != null) {
        current = null;
        if (this.onEdgeHover) this.onEdgeHover(null, false);
      }
    });
  };

  ThreeViewDrawing.prototype.setData = function (mesh, views) {
    this.mesh = mesh;
    this.views = views;
  };

  ThreeViewDrawing.prototype.setOptions = function (options) {
    Object.assign(this.options, options || {});
  };

  ThreeViewDrawing.prototype.computeLayout = function () {
    if (!this.views) return null;
    const wrap = this.svg.parentElement;
    const W = Math.max(240, wrap.clientWidth);
    const H = Math.max(300, wrap.clientHeight);
    const f = this.views.front, t = this.views.top, l = this.views.left;
    const fw = Math.max(0.1, f.bounds.width), fh = Math.max(0.1, f.bounds.height);
    const tw = Math.max(0.1, t.bounds.width), th = Math.max(0.1, t.bounds.height);
    const lw = Math.max(0.1, l.bounds.width), lh = Math.max(0.1, l.bounds.height);

    const marginX = 36, marginTop = 42, marginBottom = 36;
    const gap = clamp(W * 0.105, 38, 58);
    const availW = W - marginX * 2 - gap;
    const availH = H - marginTop - marginBottom - gap - 16;
    const scale = Math.max(1, Math.min(
      availW / Math.max(0.1, fw + lw),
      availH / Math.max(0.1, fh + th)
    ));

    const layoutW = fw * scale + gap + lw * scale;
    const layoutH = fh * scale + gap + th * scale;
    const x0 = (W - layoutW) / 2;
    const y0 = marginTop + Math.max(0, (availH - layoutH) / 2);
    const frontX = x0;
    const frontY = y0;
    const frontW = fw * scale;
    const frontH = fh * scale;
    const topX = frontX;
    const topY = frontY + frontH + gap;
    const leftX = frontX + frontW + gap;
    const leftY = frontY;

    return {
      W, H, scale, gap,
      frontX, frontY, frontW, frontH,
      topX, topY, topW: tw * scale, topH: th * scale,
      leftX, leftY, leftW: lw * scale, leftH: lh * scale,
      marginX, marginTop, marginBottom,
      f, t, l
    };
  };

  ThreeViewDrawing.prototype.mapPoint = function (viewId, p) {
    const L = this.layout;
    if (!L) return [0, 0];
    if (viewId === 'front') {
      return [L.frontX + (p[0] - L.f.bounds.minU) * L.scale,
      L.frontY + (p[1] - L.f.bounds.minV) * L.scale];
    }
    if (viewId === 'top') {
      return [L.topX + (p[0] - L.f.bounds.minU) * L.scale,
      L.topY + (p[1] - L.t.bounds.minV) * L.scale];
    }
    return [L.leftX + (p[0] - L.l.bounds.minU) * L.scale,
    L.leftY + (p[1] - L.f.bounds.minV) * L.scale];
  };

  ThreeViewDrawing.prototype.render = function () {
    this.layout = this.computeLayout();
    if (!this.mesh || !this.views || !this.layout) {
      this.svg.innerHTML = '';
      return;
    }
    const L = this.layout;
    const parts = [];
    parts.push(`<style>
      .edge .ink{transition:stroke .12s ease, stroke-width .12s ease}
      g.edge:hover .ink{stroke:#d66138 !important;stroke-width:2.7 !important}
      g.edge.hl .ink{stroke:#d66138 !important;stroke-width:2.9 !important}
      .hit{stroke:transparent;stroke-width:11;pointer-events:stroke}
      .focus-frame{animation:focusPulse 1.5s ease-in-out infinite}
      @keyframes focusPulse{0%,100%{opacity:.35}50%{opacity:.95}}
      text{user-select:none}
    </style>`);
    parts.push(`<defs>
      <pattern id="hatch-guide" width="7" height="7" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
        <line x1="0" y1="0" x2="0" y2="7" stroke="#b7c9dc" stroke-width="0.6" opacity=".45"/>
      </pattern>
    </defs>`);

    const titleFont = '10px "Microsoft YaHei", sans-serif';
    const labelColor = '#6f695d';

    // soft layout frames
    if (this.options.guides) {
      const frames = [
        [L.frontX, L.frontY, L.frontW, L.frontH],
        [L.topX, L.topY, L.topW, L.topH],
        [L.leftX, L.leftY, L.leftW, L.leftH]
      ];
      for (const [x, y, w, h] of frames) {
        parts.push(`<rect x="${x.toFixed(2)}" y="${y.toFixed(2)}" width="${w.toFixed(2)}" height="${h.toFixed(2)}" fill="none" stroke="#d9d2c0" stroke-width="0.7" stroke-dasharray="2 3" rx="1.5"/>`);
      }
      // 长对正
      parts.push(`<line x1="${L.frontX.toFixed(2)}" y1="${(L.frontY - 8).toFixed(2)}" x2="${L.frontX.toFixed(2)}" y2="${(L.topY + L.topH + 8).toFixed(2)}" stroke="#afc7dd" stroke-width="0.75" stroke-dasharray="2 4" opacity=".8"/>`);
      parts.push(`<line x1="${(L.frontX + L.frontW).toFixed(2)}" y1="${(L.frontY - 8).toFixed(2)}" x2="${(L.frontX + L.frontW).toFixed(2)}" y2="${(L.topY + L.topH + 8).toFixed(2)}" stroke="#afc7dd" stroke-width="0.75" stroke-dasharray="2 4" opacity=".8"/>`);
      // 高平齐
      parts.push(`<line x1="${(L.frontX - 8).toFixed(2)}" y1="${L.frontY.toFixed(2)}" x2="${(L.leftX + L.leftW + 8).toFixed(2)}" y2="${L.frontY.toFixed(2)}" stroke="#afc7dd" stroke-width="0.75" stroke-dasharray="2 4" opacity=".8"/>`);
      parts.push(`<line x1="${(L.frontX - 8).toFixed(2)}" y1="${(L.frontY + L.frontH).toFixed(2)}" x2="${(L.leftX + L.leftW + 8).toFixed(2)}" y2="${(L.frontY + L.frontH).toFixed(2)}" stroke="#afc7dd" stroke-width="0.75" stroke-dasharray="2 4" opacity=".8"/>`);
      // 45° miter
      const mx = L.frontX + L.frontW;
      const my = L.frontY + L.frontH;
      const ml = Math.max(20, L.gap * 0.72);
      parts.push(`<line x1="${mx.toFixed(2)}" y1="${my.toFixed(2)}" x2="${(mx + ml).toFixed(2)}" y2="${(my + ml).toFixed(2)}" stroke="#b9a98b" stroke-width="0.8" opacity=".7"/>`);
      parts.push(`<text x="${(mx + ml + 2).toFixed(2)}" y="${(my + ml + 2).toFixed(2)}" font-family='${'Microsoft YaHei'}' font-size="7.5" fill="#a99b80">45°</text>`);
      // width transfer ticks
      parts.push(`<line x1="${(L.topX + L.topW).toFixed(2)}" y1="${(L.topY + L.topH).toFixed(2)}" x2="${(mx + ml).toFixed(2)}" y2="${(L.topY + L.topH).toFixed(2)}" stroke="#b9a98b" stroke-width="0.7" stroke-dasharray="2 4" opacity=".55"/>`);
    }

    // center lines
    if (this.options.center) {
      for (const view of HLR.VIEW_LIST) {
        const lines = HLR.centerLines(this.mesh, view.id);
        for (const line of lines) {
          const a = this.mapPoint(view.id, line.a);
          const b = this.mapPoint(view.id, line.b);
          parts.push(`<line x1="${a[0].toFixed(2)}" y1="${a[1].toFixed(2)}" x2="${b[0].toFixed(2)}" y2="${b[1].toFixed(2)}" stroke="#9a896a" stroke-width="0.75" stroke-dasharray="8 3 1.5 3" opacity=".58"/>`);
        }
      }
    }

    // edge segments grouped by 3D edge
    const groups = new Map();
    if (this.mesh.photoComplex) {
      // Curved photo meshes can contain pixel-scale coplanar strips. Drawing
      // every strip looks like hatching; show their true outer silhouette only.
      for (const view of HLR.VIEW_LIST) {
        const pts = [];
        for (const poly of this.mesh.polygons) {
          for (const p of poly.vertices) {
            const q = HLR.projectPoint(p, view);
            pts.push([q[0], q[1]]);
          }
        }
        const hull = U.convexHull2D(pts);
        if (hull.length < 3) continue;
        const mapped = hull.map(p => this.mapPoint(view.id, p));
        let d = `M${mapped[0][0].toFixed(2)} ${mapped[0][1].toFixed(2)}`;
        for (let i = 1; i < mapped.length; i++) d += `L${mapped[i][0].toFixed(2)} ${mapped[i][1].toFixed(2)}`;
        d += 'Z';
        parts.push(`<path class="ink" d="${d}" fill="none" stroke="#26313c" stroke-width="1.85" stroke-linejoin="round" stroke-linecap="round"/>`);
      }
    } else {
      for (const view of HLR.VIEW_LIST) {
        const data = this.views[view.id];
        for (const seg of data.segments) {
          if (seg.hidden && !this.options.hidden) continue;
          if (seg.hidden && seg.silhouette) continue;
          const a = this.mapPoint(view.id, seg.a);
          const b = this.mapPoint(view.id, seg.b);
          if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.15) continue;
          let rec = groups.get(seg.edgeId);
          if (!rec) {
            rec = { id: seg.edgeId, segs: [] };
            groups.set(seg.edgeId, rec);
          }
          rec.segs.push({ a, b, hidden: seg.hidden, outline: seg.outline });
        }
      }
    }

    const cutColor = this.options.cutTint ? '#2b776e' : '#26313c';
    for (const rec of groups.values()) {
      const e = this.mesh.topology.edges[rec.id];
      const isCutEdge = !!(e && e.mat === 'cut');
      parts.push(`<g class="edge" data-edge-id="${rec.id}">`);
      for (const s of rec.segs) {
        const tinted = isCutEdge && !s.outline;
        const visibleColor = tinted ? cutColor : '#26313c';
        const hiddenColor = tinted ? '#3d8279' : '#4c5661';
        const attrs = `x1="${s.a[0].toFixed(2)}" y1="${s.a[1].toFixed(2)}" x2="${s.b[0].toFixed(2)}" y2="${s.b[1].toFixed(2)}"`;
        if (s.hidden) {
          parts.push(`<line class="ink" ${attrs} stroke="${hiddenColor}" stroke-width="1.05" stroke-dasharray="4.2 3.2" stroke-linecap="butt" opacity=".68"/>`);
        } else {
          parts.push(`<line class="ink" ${attrs} stroke="${visibleColor}" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"/>`);
        }
        parts.push(`<line class="hit" ${attrs}/>`);
      }
      parts.push('</g>');
    }

    // labels
    const labelY = (y) => (y - 8).toFixed(2);
    parts.push(`<text x="${L.frontX.toFixed(2)}" y="${labelY(L.frontY)}" font-family="Microsoft YaHei, sans-serif" font-size="10.5" font-weight="700" fill="${labelColor}" letter-spacing="2">主视图</text>`);
    parts.push(`<text x="${L.topX.toFixed(2)}" y="${labelY(L.topY)}" font-family="Microsoft YaHei, sans-serif" font-size="10.5" font-weight="700" fill="${labelColor}" letter-spacing="2">俯视图</text>`);
    parts.push(`<text x="${L.leftX.toFixed(2)}" y="${labelY(L.leftY)}" font-family="Microsoft YaHei, sans-serif" font-size="10.5" font-weight="700" fill="${labelColor}" letter-spacing="2">左视图</text>`);

    // annotations
    parts.push(`<text x="${L.frontX.toFixed(2)}" y="${(L.topY + L.topH + 22).toFixed(2)}" font-family="Microsoft YaHei, sans-serif" font-size="7.5" fill="#a89f8d" letter-spacing="1">第一角投影 · 平行投影</text>`);
    parts.push(`<text x="${(L.frontX + L.frontW).toFixed(2)}" y="${(L.topY + L.topH + 22).toFixed(2)}" text-anchor="end" font-family="Cascadia Mono, Consolas, monospace" font-size="7.5" fill="#b3a992">${this.mesh.title || ''}</text>`);

    this.svg.setAttribute('viewBox', `0 0 ${L.W} ${L.H}`);
    this.svg.innerHTML = parts.join('');
    if (this.highlightEdge != null) this.setHighlight(this.highlightEdge);
    if (this.focusView) this.setFocus(this.focusView);
  };

  ThreeViewDrawing.prototype.setFocus = function (viewId) {
    this.focusView = viewId || null;
    this.svg.querySelectorAll('.focus-frame').forEach(el => el.remove());
    if (!viewId || !this.layout) return;
    const L = this.layout;
    let x, y, w, h;
    if (viewId === 'front') { x = L.frontX; y = L.frontY; w = L.frontW; h = L.frontH; }
    else if (viewId === 'top') { x = L.topX; y = L.topY; w = L.topW; h = L.topH; }
    else { x = L.leftX; y = L.leftY; w = L.leftW; h = L.leftH; }
    const pad = 7;
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('class', 'focus-frame');
    rect.setAttribute('x', (x - pad).toFixed(2));
    rect.setAttribute('y', (y - pad).toFixed(2));
    rect.setAttribute('width', (w + pad * 2).toFixed(2));
    rect.setAttribute('height', (h + pad * 2).toFixed(2));
    rect.setAttribute('rx', '5');
    rect.setAttribute('fill', 'rgba(223,99,60,.035)');
    rect.setAttribute('stroke', '#d66138');
    rect.setAttribute('stroke-width', '1.3');
    rect.setAttribute('stroke-dasharray', '5 4');
    const firstEdge = this.svg.querySelector('g.edge');
    if (firstEdge && firstEdge.parentNode === this.svg) this.svg.insertBefore(rect, firstEdge);
    else this.svg.appendChild(rect);
  };

  ThreeViewDrawing.prototype.setHighlight = function (edgeId) {
    this.highlightEdge = edgeId;
    const old = this.svg.querySelectorAll('g.edge.hl');
    old.forEach(el => el.classList.remove('hl'));
    if (edgeId != null) {
      const g = this.svg.querySelector(`g.edge[data-edge-id="${edgeId}"]`);
      if (g) g.classList.add('hl');
    }
  };

  ThreeViewDrawing.prototype.exportSVG = function () {
    if (!this.views) return '';
    const clone = this.svg.cloneNode(true);
    clone.setAttribute('xmlns', NS);
    clone.setAttribute('width', this.layout ? this.layout.W : 800);
    clone.setAttribute('height', this.layout ? this.layout.H : 600);
    clone.querySelectorAll('.hit').forEach(el => el.remove());
    clone.querySelectorAll('.hover,.hl').forEach(el => el.classList.remove('hover', 'hl'));
    const rect = document.createElementNS(NS, 'rect');
    rect.setAttribute('x', '0'); rect.setAttribute('y', '0');
    rect.setAttribute('width', '100%'); rect.setAttribute('height', '100%');
    rect.setAttribute('fill', '#fbfaf4');
    clone.insertBefore(rect, clone.firstChild);
    const style = document.createElementNS(NS, 'style');
    style.textContent = 'text{font-family:"Microsoft YaHei","PingFang SC",sans-serif}';
    clone.insertBefore(style, rect.nextSibling);
    return new XMLSerializer().serializeToString(clone);
  };

  ThreeViewDrawing.prototype.exportPNG = function (scale = 2) {
    return new Promise((resolve, reject) => {
      const svgText = this.exportSVG();
      if (!svgText) { reject(new Error('no drawing')); return; }
      const W = this.layout ? this.layout.W : 800;
      const H = this.layout ? this.layout.H : 600;
      const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(W * scale);
        canvas.height = Math.round(H * scale);
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#fbfaf4';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        URL.revokeObjectURL(url);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('PNG render failed')); };
      img.src = url;
    });
  };

  DG.ThreeViewDrawing = ThreeViewDrawing;
})(window);
