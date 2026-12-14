/* ============================================================
   三视图实验室 — utilities
   Classic script, no external dependencies.
   ============================================================ */
(function (global) {
  'use strict';

  const DG = global.DG = global.DG || {};

  const EPS = 1e-7;
  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;

  const clamp = (v, a, b) => v < a ? a : (v > b ? b : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const invLerp = (a, b, v) => (v - a) / (b - a || 1);
  const smoothstep = t => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
  const easeInOutCubic = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
  const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
  const mod = (n, m) => ((n % m) + m) % m;
  const nearly = (a, b, eps = 1e-6) => Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));

  function v3(x = 0, y = 0, z = 0) { return [x, y, z]; }
  const vadd = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
  const vsub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const vmul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
  const vdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const vcross = (a, b) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0]
  ];
  const vlen = a => Math.hypot(a[0], a[1], a[2]);
  const vlen2 = a => a[0] * a[0] + a[1] * a[1] + a[2] * a[2];
  function vnorm(a) {
    const l = vlen(a);
    return l > 1e-12 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
  }
  const vlerp = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
  const vdist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
  const vneg = a => [-a[0], -a[1], -a[2]];
  const vround = (a, digits = 6) => {
    const f = Math.pow(10, digits);
    return [Math.round(a[0] * f) / f, Math.round(a[1] * f) / f, Math.round(a[2] * f) / f];
  };

  function planeFromPoints(a, b, c) {
    let n = vnorm(vcross(vsub(b, a), vsub(c, a)));
    if (vlen2(n) < 0.5) return null;
    return { n, w: vdot(n, a) };
  }

  function colorToRgb(hex) {
    if (Array.isArray(hex)) return hex.slice(0, 3);
    let h = String(hex).replace('#', '');
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  function rgbToHex(rgb) {
    return '#' + rgb.map(v => clamp(Math.round(v), 0, 255).toString(16).padStart(2, '0')).join('');
  }
  function mixColor(a, b, t) {
    const A = colorToRgb(a), B = colorToRgb(b);
    return rgbToHex([lerp(A[0], B[0], t), lerp(A[1], B[1], t), lerp(A[2], B[2], t)]);
  }
  function shadeColor(hex, factor, ambient) {
    ambient = ambient == null ? 0 : ambient;
    const c = colorToRgb(hex);
    return rgbToHex(c.map(v => clamp(v * factor + 255 * ambient, 0, 255)));
  }
  function rgba(hex, alpha) {
    const c = colorToRgb(hex);
    return `rgba(${c[0]},${c[1]},${c[2]},${alpha})`;
  }

  function hexId(prefix = '') {
    return prefix + Math.random().toString(36).slice(2, 9);
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 3000);
  }
  function downloadText(text, filename, mime = 'text/plain;charset=utf-8') {
    downloadBlob(new Blob([text], { type: mime }), filename);
  }

  function formatNumber(v, digits = 2) {
    return Number(v).toFixed(digits).replace(/\.?0+$/, '');
  }

  function debounce(fn, wait) {
    let t = 0;
    const wrapped = function (...args) {
      clearTimeout(t);
      t = setTimeout(() => fn.apply(this, args), wait);
    };
    wrapped.cancel = () => clearTimeout(t);
    wrapped.flush = (...args) => { clearTimeout(t); fn.apply(null, args); };
    return wrapped;
  }

  function throttleRaf(fn) {
    let scheduled = false, lastArgs = null;
    return function (...args) {
      lastArgs = args;
      if (scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        fn.apply(null, lastArgs);
      });
    };
  }

  function pointInPolygon2D(p, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i][0], yi = poly[i][1];
      const xj = poly[j][0], yj = poly[j][1];
      const intersect = ((yi > p[1]) !== (yj > p[1])) &&
        (p[0] < (xj - xi) * (p[1] - yi) / (yj - yi + 1e-20) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  }

  function pointInConvexPolygon2D(p, poly) {
    let sign = 0;
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      const cross = (b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0]);
      if (Math.abs(cross) < 1e-9) continue;
      const s = Math.sign(cross);
      if (sign === 0) sign = s;
      else if (s !== sign) return false;
    }
    return true;
  }

  function polygonArea2D(poly) {
    let a = 0;
    for (let i = 0; i < poly.length; i++) {
      const p = poly[i], q = poly[(i + 1) % poly.length];
      a += p[0] * q[1] - q[0] * p[1];
    }
    return a * 0.5;
  }

  function roundRect(ctx, x, y, w, h, r) {
    r = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function convexHull2D(points) {
    if (!points || points.length < 3) return points ? points.slice() : [];
    const pts = points.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lower = [];
    for (const p of pts) {
      while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop();
      lower.push(p);
    }
    const upper = [];
    for (let i = pts.length - 1; i >= 0; i--) {
      const p = pts[i];
      while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop();
      upper.push(p);
    }
    lower.pop(); upper.pop();
    return lower.concat(upper);
  }

  function isEditableTarget(el) {
    if (!el) return false;
    const tag = (el.tagName || '').toLowerCase();
    return tag === 'input' || tag === 'textarea' || tag === 'select' || el.isContentEditable;
  }

  DG.util = {
    EPS, TAU, DEG, clamp, lerp, invLerp, smoothstep, easeInOutCubic, easeOutCubic, mod, nearly,
    v3, vadd, vsub, vmul, vdot, vcross, vlen, vlen2, vnorm, vlerp, vdist, vneg, vround,
    planeFromPoints, colorToRgb, rgbToHex, mixColor, shadeColor, rgba, hexId,
    downloadBlob, downloadText, formatNumber, debounce, throttleRaf,
    pointInPolygon2D, pointInConvexPolygon2D, polygonArea2D, roundRect, isEditableTarget, convexHull2D
  };
})(window);
