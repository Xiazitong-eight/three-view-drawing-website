/* ============================================================
   Application shell and interaction
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const P = DG.primitives;
  const CSG = DG.csg;
  const M = DG.mesh;
  const HLR = DG.hlr;

  const STORAGE_KEY = 'dg-threeview-lab-v1';
  const ROUND_IDS = ['cylinder', 'cone', 'roundFrustum', 'sphere'];

  const LIGHTS = [
    { name: '教室白光', az: 38, el: 52, body: '#d89a61' },
    { name: '暖色侧光', az: 64, el: 30, body: '#d98d58' },
    { name: '冷色顶光', az: -20, el: 76, body: '#c99d84' },
    { name: '柔和补光', az: -50, el: 32, body: '#d6a06f' }
  ];

  const PRESETS = {
    tetrahedron: {
      primitive: 'pyramid3',
      params: { edge: 1.55, height: 1.85 },
      describe: '三棱锥'
    },
    'notched-pyramid': {
      primitive: 'pyramid4',
      params: { edge: 1.6, height: 1.9 },
      notch: { width: 0.46, height: 0.43, depth: 0.46 },
      describe: '四棱锥侧面开矩形口'
    },
    'cut-pyramid-corner': {
      primitive: 'pyramid4',
      params: { edge: 1.55, height: 1.9 },
      plane: { azimuth: 45, tilt: 90, offset: 0.18, keepSide: 'negative' },
      describe: '四棱锥竖直切角'
    },
    'oblique-prism': {
      primitive: 'prism6',
      params: { edge: 0.92, height: 1.9 },
      plane: { azimuth: 12, tilt: 58, offset: 0.2, keepSide: 'negative' },
      describe: '六棱柱斜切'
    },
    'cylinder-oblique': {
      primitive: 'cylinder',
      params: { radius: 0.78, height: 1.9 },
      plane: { azimuth: 0, tilt: 58, offset: 0.2, keepSide: 'negative' },
      describe: '圆柱斜切'
    },
    'cone-cut': {
      primitive: 'cone',
      params: { radius: 0.88, height: 1.95 },
      plane: { azimuth: 25, tilt: 57, offset: 0.02, keepSide: 'negative' },
      describe: '圆锥斜切'
    }
  };

  function groupCentroid(g) {
    let cx = 0, cy = 0, cz = 0, total = 0;
    for (const poly of g.polygons) {
      const a = poly.vertices[0];
      for (let i = 1; i < poly.vertices.length - 1; i++) {
        const b = poly.vertices[i], c = poly.vertices[i + 1];
        const cr = U.vcross(U.vsub(b, a), U.vsub(c, a));
        const area = U.vlen(cr) * 0.5;
        const cc = U.vmul(U.vadd(U.vadd(a, b), c), 1 / 3);
        cx += cc[0] * area; cy += cc[1] * area; cz += cc[2] * area;
        total += area;
      }
    }
    if (total < 1e-9) {
      let c = [0, 0, 0], n = 0;
      for (const p of g.polygons) for (const v of p.vertices) { c = U.vadd(c, v); n++; }
      return U.vmul(c, 1 / Math.max(1, n));
    }
    return [cx / total, cy / total, cz / total];
  }

  function groupArea(g) {
    let s = 0;
    for (const poly of g.polygons) s += M.polygonArea3D(poly.vertices);
    return s;
  }

  function findPreferredFace(mesh, target) {
    target = U.vnorm(target || [0.18, 0.36, 0.92]);
    const topo = M.ensureTopology(mesh);
    let best = null, bestScore = -Infinity;
    for (const g of topo.groups) {
      if (g.n[1] < -0.75) continue;
      const area = groupArea(g);
      if (area < 0.04) continue;
      const score = U.vdot(g.n, target) + Math.min(0.16, Math.log(1 + area) * 0.035) - (g.n[1] > 0.96 ? 0.5 : 0);
      if (score > bestScore) {
        bestScore = score;
        best = { group: g, point: groupCentroid(g), normal: g.n.slice(), area };
      }
    }
    if (!best) {
      const b = mesh.bounds;
      best = { group: null, point: [b.center[0], b.center[1], b.max[2]], normal: [0, 0, 1], area: 0 };
    }
    return best;
  }

  function planeOpFromSpec(mesh, spec) {
    const b = mesh.bounds;
    const cp = CSG.makeCutPlane(b.center, b.radius, spec.azimuth, spec.tilt, spec.offset, spec.keepSide);
    return {
      type: 'plane',
      n: cp.normal.slice(),
      point: cp.point.slice(),
      keepSide: spec.keepSide,
      span: b.radius * 8,
      label: `截平面 ${Math.round(spec.tilt)}°/${Math.round(spec.azimuth)}°`
    };
  }

  function notchOpFromFace(face, spec) {
    return {
      type: 'notch',
      point: face.point.slice(),
      normal: face.normal.slice(),
      width: spec.width,
      height: spec.height,
      depth: spec.depth,
      label: '矩形缺口'
    };
  }

  function applyStoredOperation(mesh, op) {
    if (op.type === 'plane') {
      const n = U.vnorm(op.n);
      const S = Math.max(4, op.span || mesh.bounds.radius * 8);
      const sign = op.keepSide === 'negative' ? 1 : -1;
      const [u, v] = CSG.orthonormalBasis(n);
      const center = U.vadd(op.point, U.vmul(n, sign * S * 0.5));
      const cutter = CSG.boxMesh(center, u, v, n, S, S, S, { mat: 'cut' });
      return CSG.subtractMesh(mesh, cutter);
    }
    if (op.type === 'notch') {
      return CSG.applyNotch(mesh, op).mesh;
    }
    if (op.type === 'cylinder') {
      return CSG.subtractMesh(mesh, CSG.boreCutter(op.point, op.normal, op.radius, op.depth).mesh);
    }
    throw new Error('Unknown cut type: ' + op.type);
  }

  function App() {
    this.state = null;
    this.mesh = null;
    this.views = null;
    this.planePreview = null;
    this.hoverEdge = null;
    this.picking = false;
    this.pickPoint = null;
    this.drag = null;
    this.demo = null;
    this.demoRaf = 0;
    this.buildToken = 0;
    this.currentTab = 'solids';
    this.buildTimer = 0;
    this.lastBuildMs = 0;
    this.hoverRaf = 0;
    this.lastPickTime = 0;
    this.lightIndex = 0;
    this.planeMode = 'through';
    this.borePoint = null;
    this.pickMode = 'notch';
    this.el = {};
    this._init();
  }

  App.prototype._init = function () {
    const ids = [
      'polyGrid', 'roundGrid', 'paramPanel', 'paramName', 'solidName', 'stageCutBadge',
      'solidsTab', 'cutTab',
      'caseSelect', 'undoBtn', 'resetBtn', 'exportBtn', 'exportMenu', 'helpBtn', 'helpModal',
      'stage', 'scene', 'viewPresets', 'stageRail', 'drawingWrap', 'viewsSvg', 'drawingLoading',
      'viewMeta', 'showHidden', 'showGuides', 'showCenter', 'showCutTint', 'fitViewsBtn',
      'demoBanner', 'demoStep', 'demoBar', 'stopDemo', 'demoLaunch', 'pickHint', 'pickHintText', 'pickNotchBtn',
      'pickNotchLabel', 'notchPointNote', 'planeAzimuth', 'planeAzimuthOut',
      'planeTilt', 'planeTiltOut', 'planeOffset', 'planeOffsetOut', 'planeMode',
      'planeDepth', 'planeDepthOut', 'planeOffsetRow', 'planeDepthRow', 'keepSide',
      'applyPlaneBtn', 'showPlanePreview', 'notchWidth', 'notchWidthOut',
      'notchHeight', 'notchHeightOut', 'notchDepth', 'notchDepthOut',
      'applyNotchBtn', 'pickBoreBtn', 'pickBoreLabel', 'boreNote', 'boreRadius',
      'boreRadiusOut', 'boreDepth', 'boreDepthOut', 'boreDepthRow', 'boreThrough',
      'boreCoaxBtn', 'applyBoreBtn',
      'applyNotchBtn', 'cutHistory', 'cutCount', 'clearCutsBtn', 'statusText',
      'perfText', 'toast', 'importFile', 'anglePresets',
      'photoBtn', 'photoModal', 'photoFile', 'photoChooseBtn', 'photoUploadStep',
      'photoCropStep', 'photoMaskStep', 'photoCanvas', 'photoSplitX', 'photoSplitXOut',
      'photoSplitY', 'photoSplitYOut', 'photoAutoSplitBtn', 'photoDetectBtn',
      'photoBackUpload', 'photoCropHint', 'photoCropViews', 'photoThreshold',
      'photoDilate', 'photoRedetectBtn', 'photoBrushMode', 'photoBrushSize',
      'photoGenerateBtn', 'photoMaskHint'
    ];
    for (const id of ids) this.el[id] = document.getElementById(id);

    this.query = new URLSearchParams(location.search);
    this._installErrorTrap();
    this._buildCatalog();
    this._initThree();
    if (DG.PhotoUI) this.photoUI = new DG.PhotoUI(this);
    this._bindEvents();
    this._syncBoreOutputs();

    this.el.drawingLoading.hidden = false;
    if (this.query.has('selftest')) {
      this._runSelfTests();
      return;
    }

    const forcedSolid = this.query.get('solid');
    const forcedCase = this.query.get('case');
    if (forcedSolid && P.CATALOG[forcedSolid]) {
      this.state = {
        caseId: 'custom',
        primitiveId: forcedSolid,
        params: P.defaultParams(forcedSolid),
        cuts: []
      };
      this._renderParams();
      this.el.caseSelect.value = 'custom';
      this._updateSolidCards();
      this.rebuild({ frame: true });
    } else if (forcedCase && PRESETS[forcedCase]) {
      this.loadCase(forcedCase);
    } else if (!this.query.has('fresh') && this._restoreState()) {
      // restored
    } else {
      this.loadCase(this.query.get('case') || 'notched-pyramid');
    }
    this._startLoop();
  };

  App.prototype._installErrorTrap = function () {
    const show = (msg) => {
      window.__DG_LAST_ERROR = msg;
      let pre = document.getElementById('boot-error');
      if (!pre) {
        pre = document.createElement('pre');
        pre.id = 'boot-error';
        pre.style.cssText = 'position:fixed;left:0;bottom:0;z-index:9999;max-width:100%;max-height:40vh;overflow:auto;background:#7b1f1f;color:#fff;font:11px monospace;padding:8px;margin:0;white-space:pre-wrap';
        document.body.appendChild(pre);
      }
      pre.textContent += msg + '\n';
      if (this.el.statusText) this.el.statusText.textContent = '运行出错：' + msg.split('\n')[0];
    };
    window.addEventListener('error', (e) => {
      show((e.message || 'Error') + (e.filename ? '\n' + e.filename + ':' + e.lineno : ''));
    });
    window.addEventListener('unhandledrejection', (e) => {
      show('Promise: ' + (e.reason && (e.reason.stack || e.reason.message) || e.reason));
    });
  };

  App.prototype._buildCatalog = function () {
    const make = (def) => {
      const btn = document.createElement('button');
      btn.className = 'solid-card';
      btn.dataset.solid = def.id;
      btn.title = def.name + ' · ' + def.en;
      btn.innerHTML = def.icon + `<span>${def.name}</span><small>${def.en}</small>`;
      return btn;
    };
    for (const def of P.allSolids()) {
      (def.group === 'poly' ? this.el.polyGrid : this.el.roundGrid).appendChild(make(def));
    }
  };

  App.prototype._initThree = function () {
    this.camera = new DG.OrbitCamera();
    this.renderer = new DG.StageRenderer(this.el.scene, this.camera);
    this.viewsDraw = new DG.ThreeViewDrawing(this.el.viewsSvg);
    this.viewsDraw.onEdgeHover = (id) => this.setHoverEdge(id, 'view');

    const onResize = U.debounce(() => {
      if (this.views) this.viewsDraw.render();
    }, 90);
    new ResizeObserver(onResize).observe(this.el.drawingWrap);
  };

  App.prototype._startLoop = function () {
    let last = performance.now();
    const tick = (now) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0.016);
      last = now;
      this.renderer.render(dt);
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  };

  /* ---------------- state / model ---------------- */

  App.prototype.computeModel = function (state) {
    const def = P.CATALOG[state.primitiveId] || (state.primitiveId === 'photo'
      ? { name: '照片重建' } : null);
    if (!def) throw new Error('未知形体: ' + state.primitiveId);
    let mesh;
    if (state.primitiveId === 'photo') {
      if (!this.photoBaseMesh) throw new Error('照片重建模型不存在');
      mesh = M.cloneMesh(this.photoBaseMesh);
    } else {
      mesh = P.build(state.primitiveId, state.params);
    }
    let applied = 0;
    for (const op of state.cuts) {
      let next;
      try { next = applyStoredOperation(mesh, op); }
      catch (e) { console.warn('cut skipped', e); continue; }
      if (!next || next.polygons.length < 4) continue;
      if (next.volume < mesh.volume - 1e-7) {
        mesh = next;
        applied++;
      }
    }
    mesh.primitiveId = state.primitiveId;
    mesh.params = Object.assign({}, state.params);
    mesh.title = def.name;
    mesh.cutCount = applied;
    mesh.showCenterline = ROUND_IDS.includes(state.primitiveId)
      && !(this.photoBaseMesh && state.primitiveId === 'photo');
    mesh.centerAxisU = 0;
    mesh.centerAxisV = 0;
    M.buildTopology(mesh);
    if (state.primitiveId === 'photo') {
      mesh.photoComplex = applied === 0 && mesh.topology.groups.length > 40;
    }
    const views = HLR.buildAllViews(mesh);
    return { mesh, views, applied };
  };

  App.prototype.rebuild = function (opts) {
    opts = opts || {};
    const token = ++this.buildToken;
    this.el.drawingLoading.hidden = false;
    this.el.drawingLoading.textContent = '正在计算隐藏线…';
    this.el.statusText.textContent = '正在重建立体与三视图…';
    clearTimeout(this.buildTimer);
    this.buildTimer = setTimeout(() => {
      if (token !== this.buildToken) return;
      const t0 = performance.now();
      try {
        const result = this.computeModel(this.state);
        if (token !== this.buildToken) return;
        this.mesh = result.mesh;
        this.views = result.views;
        this.lastBuildMs = performance.now() - t0;
        this.renderer.setMesh(this.mesh, !!opts.frame);
        this.renderer.setViews(this.views);
        this.renderer.setOptions({ highlightEdge: null, demo: null });
        this.hoverEdge = null;
        this.viewsDraw.setData(this.mesh, this.views);
        this.viewsDraw.setHighlight(null);
        this.viewsDraw.render();
        this.el.drawingLoading.hidden = true;
        this._updateUI();
        this._updateCutPreview();
        this._saveState();
      } catch (err) {
        console.error(err);
        this.el.drawingLoading.hidden = false;
        this.el.drawingLoading.textContent = '计算失败，请调整参数';
        this.el.statusText.textContent = '计算失败：' + (err.message || err);
        this.toast('无法生成该形体：' + (err.message || err));
      }
    }, 12);
  };

  App.prototype._updateUI = function () {
    if (!this.mesh) return;
    const def = P.CATALOG[this.state.primitiveId] || { name: '照片重建' };
    this.el.solidName.textContent = def.name;
    this.el.stageCutBadge.hidden = this.state.cuts.length === 0;
    this.el.stageCutBadge.textContent = this.state.cuts.length ? `已截切 ${this.state.cuts.length}` : '';
    this.el.cutCount.textContent = `${this.state.cuts.length} 次`;
    this.el.undoBtn.disabled = this.state.cuts.length === 0;
    this.el.viewMeta.textContent = this.state.cuts.length ? `${this.state.cuts.length} 次截切` : '完整形体';
    this.el.caseSelect.value = PRESETS[this.state.caseId] ? this.state.caseId : 'custom';
    this._updateSolidCards();

    const topo = this.mesh.topology;
    this.el.perfText.textContent = `面 ${this.mesh.polygons.length} · 棱 ${topo ? topo.edges.length : 0} · ${Math.max(1, Math.round(this.lastBuildMs))}ms`;
    const cutText = this.state.cuts.length ? ` · ${this.state.cuts.length} 次截切` : '';
    this.el.statusText.textContent = `${def.name}${cutText} · 三视图已更新 · 长对正 高平齐 宽相等`;
    this._updateHistory();
  };

  App.prototype._updateSolidCards = function () {
    document.querySelectorAll('.solid-card').forEach(card => {
      card.classList.toggle('active', card.dataset.solid === this.state.primitiveId);
    });
    this.el.paramName.textContent = (P.CATALOG[this.state.primitiveId] || { name: '照片重建' }).name;
  };

  App.prototype._updateHistory = function () {
    const box = this.el.cutHistory;
    if (!this.state.cuts.length) {
      box.innerHTML = `<div class="empty-history">还没有切割<br><span>当前是完整立体</span></div>`;
      return;
    }
    box.innerHTML = this.state.cuts.map((op, i) => `
      <div class="history-item">
        <i>${String(i + 1).padStart(2, '0')}</i>
        <span>${op.label || (op.type === 'plane' ? '截平面' : (op.type === 'cylinder' ? '圆柱孔' : '矩形缺口'))}</span>
        <button data-remove-cut="${i}" title="删除这次切割">×</button>
      </div>
    `).join('');
  };

  App.prototype._saveState = function () {
    if (this.state && this.state.primitiveId === 'photo') return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: 1,
        state: this.state,
        savedAt: Date.now()
      }));
    } catch (e) { /* file:// may block localStorage */ }
  };

  App.prototype._restoreState = function () {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return false;
      const data = JSON.parse(raw);
      const s = data && data.state;
      if (!s || s.primitiveId === 'photo' || !P.CATALOG[s.primitiveId] || !Array.isArray(s.cuts)) return false;
      this.state = {
        caseId: s.caseId || 'custom',
        primitiveId: s.primitiveId,
        params: Object.assign(P.defaultParams(s.primitiveId), s.params || {}),
        cuts: s.cuts
      };
      this._renderParams();
      this.el.caseSelect.value = PRESETS[this.state.caseId] ? this.state.caseId : 'custom';
      this.rebuild({ frame: true });
      return true;
    } catch (e) {
      return false;
    }
  };

  /* ---------------- catalogue and parameters ---------------- */

  App.prototype.setPhotoMesh = function (mesh) {
    this.photoBaseMesh = M.cloneMesh(mesh);
    this.photoBaseMesh.primitiveId = 'photo';
    this.photoBaseMesh.title = '照片重建';
    this.photoBaseMesh.smoothAngleDeg = mesh.smoothAngleDeg || 30;
    this.state = {
      caseId: 'custom',
      primitiveId: 'photo',
      params: {},
      cuts: []
    };
    this.pickPoint = null;
    this.borePoint = null;
    this._renderParams();
    this.el.caseSelect.value = 'custom';
    this._updateSolidCards();
    this._setTab('solids');
    this.rebuild({ frame: true });
    this.toast('照片立体已生成，可继续截切或挖孔');
  };

  App.prototype.selectSolid = function (id) {
    if (!P.CATALOG[id]) return;
    this.photoBaseMesh = null;
    this.state = {
      caseId: 'custom',
      primitiveId: id,
      params: P.defaultParams(id),
      cuts: []
    };
    this.pickPoint = null;
    this.borePoint = null;
    this.pickMode = 'notch';
    this._renderParams();
    this.el.caseSelect.value = 'custom';
    this._updateSolidCards();
    this.rebuild({ frame: true });
    this.toast('已切换到' + P.CATALOG[id].name);
  };

  App.prototype._renderParams = function () {
    if (this.state.primitiveId === 'photo') {
      this.el.paramName.textContent = '照片重建';
      this.el.paramPanel.innerHTML = '<div class="hint-card" style="display:flex;margin:0"><svg viewBox="0 0 24 24" fill="none"><path d="M4 8h3l1.5-2h7L17 8h3v11H4V8Z" stroke="currentColor" stroke-width="1.5"/><circle cx="12" cy="13" r="3" stroke="currentColor" stroke-width="1.5"/></svg><p>这个立体来自照片轮廓重建。可以继续用截切工具、挖圆柱孔、导出；重新选形体即可回到标准形体库。</p></div>';
      return;
    }
    const def = P.CATALOG[this.state.primitiveId];
    this.el.paramName.textContent = def.name;
    this.el.paramPanel.innerHTML = '';
    for (const spec of def.params) {
      const row = document.createElement('div');
      row.className = 'control-row';
      const val = this.state.params[spec.key] != null ? this.state.params[spec.key] : spec.value;
      this.state.params[spec.key] = val;
      row.innerHTML = `
        <label for="param-${spec.key}">${spec.label}</label>
        <output id="out-${spec.key}">${U.formatNumber(val, 2)}</output>
        <input id="param-${spec.key}" type="range" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${val}">
      `;
      const input = row.querySelector('input');
      const out = row.querySelector('output');
      this._rangeFill(input);
      input.addEventListener('input', () => {
        const v = Number(input.value);
        this.state.params[spec.key] = v;
        out.textContent = U.formatNumber(v, 2);
        this._rangeFill(input);
        this._paramChanged();
      });
      this.el.paramPanel.appendChild(row);
    }
  };

  App.prototype._rangeFill = function (input) {
    const min = Number(input.min), max = Number(input.max), v = Number(input.value);
    const pct = ((v - min) / Math.max(1e-9, max - min)) * 100;
    input.style.setProperty('--fill', pct.toFixed(1) + '%');
  };

  App.prototype._paramChanged = function () {
    if (this.state.caseId !== 'custom') {
      this.state.caseId = 'custom';
      this.el.caseSelect.value = 'custom';
    }
    clearTimeout(this.paramTimer);
    this.paramTimer = setTimeout(() => this.rebuild({ frame: false }), 110);
  };

  /* ---------------- case loading ---------------- */

  App.prototype.loadCase = function (caseId) {
    this.photoBaseMesh = null;
    const preset = PRESETS[caseId];
    if (!preset) {
      if (caseId === 'custom') {
        this.state = {
          caseId: 'custom', primitiveId: this.state ? this.state.primitiveId : 'pyramid4',
          params: this.state ? Object.assign({}, this.state.params) : P.defaultParams('pyramid4'),
          cuts: []
        };
        this._renderParams();
        this._updateSolidCards();
        this.rebuild({ frame: true });
      }
      return;
    }
    const params = Object.assign(P.defaultParams(preset.primitive), preset.params || {});
    const base = P.build(preset.primitive, params);
    const cuts = [];
    if (preset.plane) cuts.push(planeOpFromSpec(base, preset.plane));
    if (preset.notch) {
      const face = findPreferredFace(base, this._notchTarget());
      cuts.push(notchOpFromFace(face, preset.notch));
    }
    this.state = {
      caseId,
      primitiveId: preset.primitive,
      params,
      cuts
    };
    this.pickPoint = null;
    this.borePoint = null;
    this.pickMode = 'notch';
    this.el.caseSelect.value = caseId;
    this._renderParams();
    this._updateSolidCards();
    this._setTab('solids');
    this.rebuild({ frame: true });
  };

  App.prototype._notchTarget = function () {
    return [0.18, 0.32, 0.93];
  };

  /* ---------------- cuts ---------------- */

  App.prototype.tryPushCut = function (op, successMessage) {
    if (!this.mesh) return false;
    let test;
    try { test = applyStoredOperation(this.mesh, op); }
    catch (e) { console.warn(e); this.toast('这次切割计算失败，请调整参数'); return false; }
    const removed = this.mesh.volume - test.volume;
    if (!test.polygons.length || test.volume < 1e-8) {
      this.toast('切得太多，实体被完全切掉了');
      return false;
    }
    if (removed < Math.max(1e-5, this.mesh.volume * 2e-5)) {
      this.toast('截平面没有切到实体，请调整偏移或角度');
      return false;
    }
    if (test.volume < this.mesh.volume * 0.12) {
      this.toast('这次切割会去掉大部分实体，请把平面偏移调小或切换保留侧');
      return false;
    }
    this.state.cuts.push(op);
    this.pickPoint = null;
    this.borePoint = null;
    this.rebuild({ frame: false });
    this.toast(successMessage || '切割完成');
    return true;
  };

  App.prototype._planeFrame = function (mesh) {
    const b = mesh.bounds;
    const az = Number(this.el.planeAzimuth.value);
    const tilt = Number(this.el.planeTilt.value);
    const keepSide = this.el.keepSide.querySelector('.active').dataset.side;
    const azr = az * U.DEG, tiltR = tilt * U.DEG;
    const n = U.vnorm([
      Math.sin(tiltR) * Math.sin(azr),
      Math.cos(tiltR),
      Math.sin(tiltR) * Math.cos(azr)
    ]);
    const limited = this.planeMode === 'depth';
    const depth = Number(this.el.planeDepth.value);
    let p0;
    if (limited) {
      let minP = Infinity, maxP = -Infinity;
      for (const poly of mesh.polygons) {
        for (const p of poly.vertices) {
          const d = U.vdot(n, p);
          if (d < minP) minP = d;
          if (d > maxP) maxP = d;
        }
      }
      // The cut is a layer of the requested thickness measured from the outer surface.
      const planeD = keepSide === 'positive' ? minP + depth : maxP - depth;
      p0 = U.vadd(b.center, U.vmul(n, planeD - U.vdot(n, b.center)));
    } else {
      p0 = U.vadd(b.center, U.vmul(n, Number(this.el.planeOffset.value) * b.radius));
    }
    const [u, v] = CSG.orthonormalBasis(n);
    return { normal: n, point: p0, u, v, limited, depth, radius: b.radius, keepSide };
  };

  App.prototype._applyPlane = function () {
    if (!this.mesh) return;
    const f = this._planeFrame(this.mesh);
    const op = {
      type: 'plane',
      n: f.normal.slice(),
      point: f.point.slice(),
      keepSide: f.keepSide,
      span: this.mesh.bounds.radius * 8,
      limited: f.limited,
      depth: f.depth,
      label: f.limited
        ? `定深切 ${f.depth.toFixed(2)}`
        : `截平面 ${Math.round(Number(this.el.planeTilt.value))}° / ${Math.round(Number(this.el.planeAzimuth.value))}°`
    };
    if (this.tryPushCut(op, f.limited ? '定深切割完成' : '截平面切割完成')) {
      this._updateCutPreview();
    }
  };

  App.prototype._applyNotch = function () {
    if (!this.mesh) return;
    let point = this.pickPoint;
    if (!point) {
      const face = findPreferredFace(this.mesh, this._notchTarget());
      point = { point: face.point, normal: face.normal };
      this.pickPoint = point;
      this._updateNotchNote('自动选择正前方表面');
    }
    const op = {
      type: 'notch',
      point: point.point.slice(),
      normal: point.normal.slice(),
      width: Number(this.el.notchWidth.value),
      height: Number(this.el.notchHeight.value),
      depth: Number(this.el.notchDepth.value),
      label: '矩形缺口'
    };
    if (this.tryPushCut(op, '已挖出矩形缺口')) {
      this.pickPoint = null;
      this.el.showPlanePreview.checked = false;
      this._updateNotchNote('缺口已生成 · 可再点选表面继续挖切');
      this.renderer.setOptions({ notchPreview: null });
      this._updateCutPreview();
    }
  };

  App.prototype._updateCutPreview = function () {
    if (!this.mesh || this.currentTab !== 'cut') {
      this.renderer.setOptions({ planePreview: null, notchPreview: null, borePreview: null });
      return;
    }
    let cp = null;
    if (this.el.showPlanePreview.checked && !this.pickPoint && !this.borePoint) {
      const f = this._planeFrame(this.mesh);
      cp = Object.assign({}, f, { thickness: f.limited ? f.depth : 0 });
    }
    this.planePreview = cp;
    let np = null;
    if (this.pickPoint && this.pickMode === 'notch') {
      np = {
        point: this.pickPoint.point,
        normal: this.pickPoint.normal,
        width: Number(this.el.notchWidth.value),
        height: Number(this.el.notchHeight.value),
        depth: Number(this.el.notchDepth.value)
      };
    }
    let bp = null;
    if (this.borePoint) {
      bp = {
        point: this.borePoint.point,
        normal: this.borePoint.normal,
        radius: Number(this.el.boreRadius.value),
        depth: this._boreDepth()
      };
    }
    this.renderer.setOptions({ planePreview: cp, notchPreview: np, borePreview: bp });
  };

  App.prototype._boreDepth = function () {
    if (this.el.boreThrough.checked) {
      return this.mesh ? this.mesh.bounds.radius * 2.6 : 2;
    }
    return Number(this.el.boreDepth.value);
  };

  App.prototype._updateBoreNote = function (text) {
    this.el.boreNote.textContent = text;
  };

  App.prototype._applyBore = function () {
    if (!this.mesh) return;
    let point = this.borePoint;
    if (!point) {
      const face = findPreferredFace(this.mesh, [0, 0.2, 0.98]);
      point = { point: face.point, normal: face.normal };
      this.borePoint = point;
      this._updateBoreNote('自动选择正前方表面');
    }
    const op = {
      type: 'cylinder',
      point: point.point.slice(),
      normal: point.normal.slice(),
      radius: Number(this.el.boreRadius.value),
      depth: this._boreDepth(),
      through: this.el.boreThrough.checked,
      label: `圆柱孔 r=${Number(this.el.boreRadius.value).toFixed(2)}`
    };
    if (this.tryPushCut(op, '圆柱孔已挖出')) {
      this.borePoint = null;
      this.el.showPlanePreview.checked = false;
      this._updateBoreNote('圆孔已生成 · 可再点表面继续挖孔');
      this.renderer.setOptions({ borePreview: null });
      this._updateCutPreview();
    }
  };

  App.prototype._coaxBore = function () {
    if (!this.mesh) return;
    const b = this.mesh.bounds;
    this.borePoint = {
      point: [b.center[0], b.max[1], b.center[2]],
      normal: [0, 1, 0]
    };
    this.el.boreThrough.checked = true;
    this._syncBoreOutputs();
    this._updateBoreNote('已选择顶部中心 · 贯穿同轴孔');
    this._updateCutPreview();
  };

  App.prototype._updateNotchNote = function (text) {
    this.el.notchPointNote.textContent = text;
  };

  App.prototype.removeCut = function (index) {
    if (index < 0 || index >= this.state.cuts.length) return;
    this.state.cuts.splice(index, 1);
    this.rebuild({ frame: false });
    this.toast('已删除第 ' + (index + 1) + ' 次切割');
  };

  App.prototype.undo = function () {
    if (!this.state.cuts.length) { this.toast('没有可撤销的切割'); return; }
    this.state.cuts.pop();
    this.rebuild({ frame: false });
    this.toast('已撤销最近一次切割');
  };

  App.prototype.reset = function () {
    if (this.state.primitiveId === 'photo') {
      this.state.cuts = [];
      this.pickPoint = null;
      this.borePoint = null;
      this.rebuild({ frame: true });
      this.toast('已恢复照片重建的完整立体');
      return;
    }
    if (PRESETS[this.state.caseId]) {
      this.loadCase(this.state.caseId);
      this.toast('已恢复案例初始状态');
    } else {
      this.state.cuts = [];
      this.pickPoint = null;
      this.rebuild({ frame: true });
      this.toast('已恢复完整立体');
    }
  };

  /* ---------------- 3D interaction ---------------- */

  App.prototype._bindEvents = function () {
    const e = this.el;

    document.querySelectorAll('.panel-tab').forEach(tab => {
      tab.addEventListener('click', () => this._setTab(tab.dataset.tab));
    });

    e.polyGrid.addEventListener('click', ev => {
      const card = ev.target.closest('.solid-card');
      if (card) this.selectSolid(card.dataset.solid);
    });
    e.roundGrid.addEventListener('click', ev => {
      const card = ev.target.closest('.solid-card');
      if (card) this.selectSolid(card.dataset.solid);
    });

    e.caseSelect.addEventListener('change', () => {
      if (e.caseSelect.value === 'custom') {
        this.state.cuts = [];
        this.rebuild({ frame: true });
        this.toast('已切换到自由建模');
      } else {
        this.loadCase(e.caseSelect.value);
      }
    });

    e.undoBtn.addEventListener('click', () => this.undo());
    e.resetBtn.addEventListener('click', () => this.reset());
    e.clearCutsBtn.addEventListener('click', () => this.reset());
    e.helpBtn.addEventListener('click', () => this._openHelp(true));
    e.helpModal.addEventListener('click', ev => {
      if (ev.target.closest('[data-close-modal]')) this._openHelp(false);
    });
    e.photoBtn.addEventListener('click', () => {
      if (this.photoUI) this.photoUI.open();
    });
    e.photoModal.addEventListener('click', ev => {
      if (ev.target.closest('[data-close-photo]') && this.photoUI) this.photoUI.close();
    });

    // cut controls
    const planeInputs = [e.planeAzimuth, e.planeTilt, e.planeOffset, e.planeDepth];
    for (const input of planeInputs) {
      input.addEventListener('input', () => {
        e.anglePresets.querySelectorAll('button').forEach(b => b.classList.remove('active'));
        this._syncPlaneOutputs();
      });
    }
    e.planeMode.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      this.planeMode = btn.dataset.mode;
      e.planeMode.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      this._syncPlaneOutputs();
    });
    e.anglePresets.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      e.anglePresets.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      const mode = btn.dataset.angle;
      if (mode === 'horizontal') {
        e.planeTilt.value = 0; e.planeAzimuth.value = 0; e.planeOffset.value = 0;
      } else if (mode === 'vertical') {
        e.planeTilt.value = 90; e.planeAzimuth.value = 35; e.planeOffset.value = 0;
      } else {
        e.planeTilt.value = 45; e.planeAzimuth.value = 35; e.planeOffset.value = 0;
      }
      this._syncPlaneOutputs();
    });
    e.keepSide.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      e.keepSide.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      this._updateCutPreview();
    });
    e.showPlanePreview.addEventListener('change', () => this._updateCutPreview());
    e.applyPlaneBtn.addEventListener('click', () => this._applyPlane());

    for (const input of [e.notchWidth, e.notchHeight, e.notchDepth]) {
      input.addEventListener('input', () => {
        this._syncNotchOutputs();
        this._updateCutPreview();
      });
    }
    e.pickNotchBtn.addEventListener('click', () => this._startPicking('notch'));
    e.applyNotchBtn.addEventListener('click', () => this._applyNotch());

    for (const input of [e.boreRadius, e.boreDepth]) {
      input.addEventListener('input', () => {
        this._syncBoreOutputs();
        this._updateCutPreview();
      });
    }
    e.boreThrough.addEventListener('change', () => {
      this._syncBoreOutputs();
      this._updateCutPreview();
    });
    e.pickBoreBtn.addEventListener('click', () => this._startPicking('bore'));
    e.boreCoaxBtn.addEventListener('click', () => this._coaxBore());
    e.applyBoreBtn.addEventListener('click', () => this._applyBore());

    e.cutHistory.addEventListener('click', ev => {
      const btn = ev.target.closest('[data-remove-cut]');
      if (btn) this.removeCut(Number(btn.dataset.removeCut));
    });

    // view toggles
    const syncViews = () => {
      this.viewsDraw.setOptions({
        hidden: e.showHidden.checked,
        guides: e.showGuides.checked,
        center: e.showCenter.checked,
        cutTint: e.showCutTint.checked
      });
      if (this.views) this.viewsDraw.render();
    };
    [e.showHidden, e.showGuides, e.showCenter, e.showCutTint].forEach(input => {
      input.addEventListener('change', syncViews);
    });
    e.fitViewsBtn.addEventListener('click', () => { if (this.views) this.viewsDraw.render(); });

    // stage
    this._bindCanvas();

    e.viewPresets.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      document.querySelectorAll('#viewPresets button').forEach(b => b.classList.toggle('active', b === btn));
      this.camera.animateTo(btn.dataset.view);
    });

    e.stageRail.addEventListener('click', ev => {
      const btn = ev.target.closest('[data-action]');
      if (!btn) return;
      const action = btn.dataset.action;
      if (action === 'planes') {
        btn.classList.toggle('active');
        this.renderer.setOptions({ planes: btn.classList.contains('active') });
      } else if (action === 'rays') {
        btn.classList.toggle('active');
        this.renderer.setOptions({ rays: btn.classList.contains('active') });
      } else if (action === 'light') {
        this.cycleLight();
      } else if (action === 'rotate') {
        btn.classList.toggle('active');
        this.camera.autoRotate = btn.classList.contains('active');
        this.camera.targetYaw = this.camera.yaw;
        this.camera.targetPitch = this.camera.pitch;
      } else if (action === 'reset') {
        this.camera.resetView();
        this._markView('iso');
      } else if (action === 'demo') {
        if (this.demo) this.stopDemo();
        else this.startDemo();
      }
    });

    e.scene.addEventListener('dblclick', () => {
      this.camera.resetView();
      this._markView('iso');
    });

    e.exportBtn.addEventListener('click', ev => {
      ev.stopPropagation();
      e.exportMenu.hidden = !e.exportMenu.hidden;
    });
    document.addEventListener('click', ev => {
      if (!ev.target.closest('.export-menu-wrap')) e.exportMenu.hidden = true;
    });
    document.addEventListener('click', ev => {
      const btn = ev.target.closest('[data-export]');
      if (btn) this._handleExport(btn.dataset.export);
    });
    e.importFile.addEventListener('change', () => this._importFile());
    e.stopDemo.addEventListener('click', () => this.stopDemo());
    e.demoLaunch.addEventListener('click', () => {
      if (this.demo) this.stopDemo();
      else this.startDemo();
    });

    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape') {
        if (this.picking) this._stopPicking();
        if (this.demo) this.stopDemo();
        if (!e.helpModal.hidden) this._openHelp(false);
        return;
      }
      if (U.isEditableTarget(ev.target)) return;
      if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 'z') {
        ev.preventDefault(); this.undo();
      } else if (ev.key.toLowerCase() === 'r') {
        this.camera.resetView(); this._markView('iso');
      } else if (['1', '2', '3', '4'].includes(ev.key)) {
        const id = ['iso', 'front', 'top', 'left'][Number(ev.key) - 1];
        this.camera.animateTo(id); this._markView(id);
      }
    });

    window.addEventListener('beforeunload', () => this._saveState());
  };

  App.prototype._setTab = function (tab) {
    this.currentTab = tab;
    document.querySelectorAll('.panel-tab').forEach(t => {
      const active = t.dataset.tab === tab;
      t.classList.toggle('active', active);
      t.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    this.el.solidsTab.hidden = tab !== 'solids';
    this.el.cutTab.hidden = tab !== 'cut';
    if (tab === 'cut') {
      this._syncPlaneOutputs();
      this._syncNotchOutputs();
      this._syncBoreOutputs();
    }
    this._updateCutPreview();
  };

  App.prototype._syncPlaneOutputs = function () {
    this.el.planeAzimuthOut.textContent = this.el.planeAzimuth.value + '°';
    this.el.planeTiltOut.textContent = this.el.planeTilt.value + '°';
    this.el.planeOffsetOut.textContent = Number(this.el.planeOffset.value).toFixed(2);
    this.el.planeDepthOut.textContent = Number(this.el.planeDepth.value).toFixed(2);
    this.el.planeAzimuth.style.setProperty('--fill', (Number(this.el.planeAzimuth.value) / 360 * 100).toFixed(1) + '%');
    this.el.planeTilt.style.setProperty('--fill', ((Number(this.el.planeTilt.value) + 90) / 180 * 100).toFixed(1) + '%');
    this.el.planeOffset.style.setProperty('--fill', ((Number(this.el.planeOffset.value) + 1) / 2 * 100).toFixed(1) + '%');
    this.el.planeDepth.style.setProperty('--fill', ((Number(this.el.planeDepth.value) - 0.05) / 2.15 * 100).toFixed(1) + '%');
    const limited = this.planeMode === 'depth';
    this.el.planeOffsetRow.hidden = limited;
    this.el.planeDepthRow.hidden = !limited;
    this._updateCutPreview();
  };

  App.prototype._syncBoreOutputs = function () {
    this.el.boreRadiusOut.textContent = Number(this.el.boreRadius.value).toFixed(2);
    this.el.boreDepthOut.textContent = Number(this.el.boreDepth.value).toFixed(2);
    this.el.boreDepthRow.hidden = this.el.boreThrough.checked;
    for (const id of ['boreRadius', 'boreDepth']) {
      const input = this.el[id];
      const min = Number(input.min), max = Number(input.max);
      input.style.setProperty('--fill', ((Number(input.value) - min) / (max - min) * 100).toFixed(1) + '%');
    }
  };

  App.prototype._syncNotchOutputs = function () {
    this.el.notchWidthOut.textContent = Number(this.el.notchWidth.value).toFixed(2);
    this.el.notchHeightOut.textContent = Number(this.el.notchHeight.value).toFixed(2);
    this.el.notchDepthOut.textContent = Number(this.el.notchDepth.value).toFixed(2);
    for (const id of ['notchWidth', 'notchHeight', 'notchDepth']) {
      const input = this.el[id];
      const min = Number(input.min), max = Number(input.max);
      input.style.setProperty('--fill', ((Number(input.value) - min) / (max - min) * 100).toFixed(1) + '%');
    }
  };

  App.prototype._bindCanvas = function () {
    const canvas = this.el.scene;
    canvas.addEventListener('contextmenu', ev => ev.preventDefault());
    canvas.addEventListener('pointerdown', ev => {
      if (ev.button !== 0 && ev.button !== 1 && ev.button !== 2) return;
      const mode = (ev.button === 2 || ev.button === 1) ? 'pan' : 'orbit';
      this.drag = {
        id: ev.pointerId, x: ev.clientX, y: ev.clientY,
        lastX: ev.clientX, lastY: ev.clientY, mode,
        moved: false, button: ev.button
      };
      canvas.setPointerCapture(ev.pointerId);
      canvas.classList.add('dragging');
    });
    canvas.addEventListener('pointermove', ev => {
      const rect = canvas.getBoundingClientRect();
      const sx = ev.clientX - rect.left, sy = ev.clientY - rect.top;
      if (this.drag && this.drag.id === ev.pointerId) {
        const dx = ev.clientX - this.drag.lastX;
        const dy = ev.clientY - this.drag.lastY;
        if (Math.abs(ev.clientX - this.drag.x) + Math.abs(ev.clientY - this.drag.y) > 3) this.drag.moved = true;
        this.drag.lastX = ev.clientX; this.drag.lastY = ev.clientY;
        if (this.drag.mode === 'pan') this.camera.pan(dx, dy);
        else this.camera.orbit(dx, dy);
        return;
      }
      if (this.picking) {
        const now = performance.now();
        if (now - this.lastPickTime > 70) {
          this.lastPickTime = now;
          const hit = this.renderer.pick(sx, sy);
          if (hit) {
            const point = { point: hit.point, normal: hit.group ? hit.group.n : [0, 0, 1] };
            if (this.pickMode === 'bore') {
              this.borePoint = point;
              this.renderer.setOptions({
                borePreview: {
                  point: point.point, normal: point.normal,
                  radius: Number(this.el.boreRadius.value), depth: this._boreDepth()
                }
              });
              this._updateBoreNote('表面已找到 · 单击确认位置');
            } else {
              this.pickPoint = point;
              this.renderer.setOptions({
                notchPreview: {
                  point: point.point, normal: point.normal,
                  width: Number(this.el.notchWidth.value),
                  height: Number(this.el.notchHeight.value),
                  depth: Number(this.el.notchDepth.value)
                }
              });
              this._updateNotchNote('表面已找到 · 单击确认位置');
            }
          }
        }
        return;
      }
      this._scheduleHover(sx, sy);
    });
    canvas.addEventListener('pointerup', ev => {
      if (!this.drag || this.drag.id !== ev.pointerId) return;
      const wasMoved = this.drag.moved;
      const button = this.drag.button;
      this.drag = null;
      canvas.classList.remove('dragging');
      try { canvas.releasePointerCapture(ev.pointerId); } catch (e) { }
      if (!wasMoved && button === 0) {
        const rect = canvas.getBoundingClientRect();
        const sx = ev.clientX - rect.left, sy = ev.clientY - rect.top;
        if (this.picking) this._confirmPick(sx, sy);
      }
    });
    canvas.addEventListener('pointercancel', () => {
      this.drag = null;
      canvas.classList.remove('dragging');
    });
    canvas.addEventListener('pointerleave', () => {
      if (!this.drag && !this.picking) this.setHoverEdge(null, '3d');
    });
    canvas.addEventListener('wheel', ev => {
      ev.preventDefault();
      this.camera.zoom(ev.deltaY);
    }, { passive: false });
  };

  App.prototype._scheduleHover = function (sx, sy) {
    this._hoverXY = { sx, sy };
    if (this.hoverRaf) return;
    this.hoverRaf = requestAnimationFrame(() => {
      this.hoverRaf = 0;
      if (this.drag || this.picking || !this.renderer) return;
      const edge = this.renderer.hitTestEdge(this._hoverXY.sx, this._hoverXY.sy);
      this.setHoverEdge(edge ? edge.id : null, '3d');
    });
  };

  App.prototype.setHoverEdge = function (id, source) {
    if (id === this.hoverEdge) return;
    this.hoverEdge = id;
    this.renderer.setOptions({ highlightEdge: id });
    this.viewsDraw.setHighlight(id);
  };

  App.prototype._startPicking = function (mode) {
    if (!this.mesh) return;
    this.pickMode = mode || 'notch';
    this.picking = true;
    if (this.pickMode === 'bore') this.borePoint = null;
    else this.pickPoint = null;
    this.el.scene.classList.add('picking');
    this.el.pickHint.hidden = false;
    this.el.pickHintText.textContent = this.pickMode === 'bore'
      ? '点击模型表面，放置圆柱孔'
      : '点击模型表面，放置矩形缺口';
    this.el.pickNotchBtn.classList.toggle('picking', this.pickMode === 'notch');
    this.el.pickBoreBtn.classList.toggle('picking', this.pickMode === 'bore');
    if (this.pickMode === 'bore') {
      this.el.pickBoreLabel.textContent = '点击模型表面…';
      this._updateBoreNote('在立体图上移动鼠标，点击一个表面');
    } else {
      this.el.pickNotchLabel.textContent = '点击模型表面…';
      this._updateNotchNote('在立体图上移动鼠标，点击一个表面');
    }
    this.renderer.setOptions({ planePreview: null, notchPreview: null, borePreview: null });
    this.toast(this.pickMode === 'bore' ? '点击立体表面，确定圆孔中心' : '点击立体表面，确定缺口中心');
  };

  App.prototype._stopPicking = function () {
    this.picking = false;
    this.el.scene.classList.remove('picking');
    this.el.pickHint.hidden = true;
    this.el.pickNotchBtn.classList.remove('picking');
    this.el.pickBoreBtn.classList.remove('picking');
    this.el.pickNotchLabel.textContent = '在模型上取点';
    this.el.pickBoreLabel.textContent = '在模型上取点';
    if (!this.pickPoint) this.renderer.setOptions({ notchPreview: null });
    if (!this.borePoint) this.renderer.setOptions({ borePreview: null });
    this._updateCutPreview();
  };

  App.prototype._confirmPick = function (sx, sy) {
    const hit = this.renderer.pick(sx, sy);
    if (!hit) {
      this.toast('没有点到模型，请再点一次');
      return;
    }
    const point = { point: hit.point, normal: hit.group ? hit.group.n : [0, 0, 1] };
    if (this.pickMode === 'bore') {
      this.borePoint = point;
      this._stopPicking();
      this._updateBoreNote('已选择表面点 · 调整半径后点击「挖出圆柱孔」');
      this._updateCutPreview();
      this.toast('已确定圆孔位置');
    } else {
      this.pickPoint = point;
      this._stopPicking();
      this._updateNotchNote('已选择表面点 · 调整宽高深后点击「挖出缺口」');
      this._updateCutPreview();
      this.toast('已确定缺口位置');
    }
  };

  App.prototype._markView = function (id) {
    document.querySelectorAll('#viewPresets button').forEach(b => {
      b.classList.toggle('active', b.dataset.view === id);
    });
  };

  App.prototype.cycleLight = function () {
    this.lightIndex = (this.lightIndex + 1) % LIGHTS.length;
    const light = LIGHTS[this.lightIndex];
    this.renderer.setOptions({
      lightAzimuth: light.az,
      lightElevation: light.el,
      bodyColor: light.body
    });
    const btn = this.el.stageRail.querySelector('[data-action="light"]');
    if (btn) btn.title = '切换光照：' + light.name;
    this.toast('光照：' + light.name);
  };

  /* ---------------- demo ---------------- */

  App.prototype.startDemo = function () {
    if (this.demo) return;
    if (this.picking) this._stopPicking();
    this.stopDemo(true);
    this.renderer.setOptions({ planePreview: null, notchPreview: null, planes: true, rays: true });
    this.el.stageRail.querySelector('[data-action="planes"]').classList.add('active');
    this.el.stageRail.querySelector('[data-action="rays"]').classList.add('active');
    const label = {
      front: '主视图 · 平行光线从前往后',
      top: '俯视图 · 平行光线从上往下',
      left: '左视图 · 平行光线从左往右'
    };
    this.demo = {
      start: performance.now(),
      per: 2400,
      index: 0,
      running: true
    };
    this.el.demoBanner.hidden = false;
    this.el.stageRail.querySelector('[data-action="demo"]').classList.add('active');
    this.el.demoLaunch.classList.add('active');
    this.el.demoLaunch.querySelector('span:last-child').textContent = '退出演示';
    this.el.demoStep.textContent = label.front;
    this.el.demoBar.style.width = '0%';
    this.viewsDraw.setFocus('front');
    const step = (now) => {
      if (!this.demo || !this.demo.running) return;
      const elapsed = Math.max(0, now - this.demo.start);
      const total = this.demo.per * 3;
      const idx = U.clamp(Math.floor(elapsed / this.demo.per), 0, 2);
      const local = Math.max(0, elapsed - idx * this.demo.per);
      const view = HLR.VIEW_LIST[idx].id;
      const progress = U.clamp(local / (this.demo.per * 0.72), 0, 1);
      this.renderer.setOptions({ demo: { view, progress } });
      if (idx !== this.demo.index) {
        this.demo.index = idx;
        this.viewsDraw.setFocus(view);
      }
      this.el.demoStep.textContent = label[view];
      this.el.demoBar.style.width = (U.clamp(elapsed / total, 0, 1) * 100).toFixed(1) + '%';
      if (elapsed >= total) {
        this.stopDemo(true);
        this.toast('投影演示完成：三个视图都已生成');
        return;
      }
      this.demoRaf = requestAnimationFrame(step);
    };
    this.demoRaf = requestAnimationFrame(step);
  };

  App.prototype.stopDemo = function (silent) {
    if (this.demoRaf) cancelAnimationFrame(this.demoRaf);
    this.demoRaf = 0;
    this.demo = null;
    this.el.demoBanner.hidden = true;
    this.el.demoBar.style.width = '0%';
    this.el.stageRail.querySelector('[data-action="demo"]').classList.remove('active');
    this.el.demoLaunch.classList.remove('active');
    this.el.demoLaunch.querySelector('span:last-child').textContent = '投影演示';
    this.renderer.setOptions({ demo: null });
    this.viewsDraw.setFocus(null);
    if (this.mesh) this._updateCutPreview();
    if (silent !== true && this.mesh) this.toast('已退出投影演示');
  };

  /* ---------------- export / import ---------------- */

  App.prototype._handleExport = function (kind) {
    this.el.exportMenu.hidden = true;
    if (!this.mesh) { this.toast('还没有可导出的模型'); return; }
    const name = (this.mesh.title || '三视图') + (this.state.cuts.length ? '-截切' : '');
    if (kind === 'svg') {
      U.downloadText(this.viewsDraw.exportSVG(), name + '-三视图.svg', 'image/svg+xml;charset=utf-8');
      this.toast('三视图 SVG 已导出');
    } else if (kind === 'png') {
      this.viewsDraw.exportPNG(2).then(dataUrl => {
        this._downloadDataURL(dataUrl, name + '-三视图.png');
        this.toast('三视图 PNG 已导出');
      }).catch(err => this.toast('PNG 导出失败：' + err.message));
    } else if (kind === 'stage') {
      this._downloadDataURL(this.renderer.exportPNG(), name + '-立体投影台.png');
      this.toast('立体投影台 PNG 已导出');
    } else if (kind === 'json') {
      if (this.state.primitiveId === 'photo') {
        this.toast('照片重建模型暂不支持 JSON 保存；可导出三视图 SVG/PNG');
        return;
      }
      U.downloadText(JSON.stringify({
        version: 1,
        app: '三视图实验室',
        state: this.state,
        savedAt: new Date().toISOString()
      }, null, 2), name + '.json', 'application/json;charset=utf-8');
      this.toast('工程文件已导出');
    } else if (kind === 'print') {
      this._print();
    } else if (kind === 'import') {
      this.el.importFile.click();
    }
  };

  App.prototype._downloadDataURL = function (dataUrl, filename) {
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  App.prototype._print = function () {
    const svg = this.viewsDraw.exportSVG();
    if (!svg) return;
    const w = window.open('', '_blank');
    if (!w) { this.toast('浏览器阻止了打印窗口'); return; }
    w.document.write(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>三视图 · ${this.mesh.title}</title>
      <style>
      @page{size:A4 landscape;margin:14mm}
      body{margin:0;display:flex;align-items:center;justify-content:center;min-height:100vh;font-family:"Microsoft YaHei",sans-serif}
      svg{width:100%;height:auto;max-height:92vh;background:#fbfaf4}
      </style></head><body>${svg}</body></html>`);
    w.document.close();
    setTimeout(() => w.print(), 350);
  };

  App.prototype._importFile = function () {
    const file = this.el.importFile.files && this.el.importFile.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const data = JSON.parse(String(reader.result));
        const s = data.state || data;
        if (!s.primitiveId || !P.CATALOG[s.primitiveId]) throw new Error('形体类型无法识别');
        this.state = {
          caseId: 'custom',
          primitiveId: s.primitiveId,
          params: Object.assign(P.defaultParams(s.primitiveId), s.params || {}),
          cuts: Array.isArray(s.cuts) ? s.cuts : []
        };
        this._renderParams();
        this._updateSolidCards();
        this.el.caseSelect.value = 'custom';
        this.rebuild({ frame: true });
        this.toast('工程文件已载入');
      } catch (err) {
        this.toast('导入失败：' + err.message);
      }
      this.el.importFile.value = '';
    };
    reader.readAsText(file);
  };

  /* ---------------- misc UI ---------------- */

  App.prototype._openHelp = function (open) {
    this.el.helpModal.hidden = !open;
  };

  App.prototype.toast = function (text) {
    const el = this.el.toast;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => el.classList.remove('show'), 2200);
  };

  /* ---------------- self tests ---------------- */

  App.prototype._runSelfTests = function () {
    const results = { primitives: [], presets: [], errors: [] };
    const testMesh = (name, mesh) => {
      const topo = M.buildTopology(mesh);
      const openEdges = topo.edges.filter(e => e.groups.length !== 2).length;
      return {
        name,
        polygons: mesh.polygons.length,
        volume: +mesh.volume.toFixed(5),
        groups: topo.groups.length,
        edges: topo.edges.length,
        openEdges
      };
    };
    for (const def of P.allSolids()) {
      try {
        const m = P.build(def.id);
        results.primitives.push(testMesh(def.id, m));
      } catch (e) {
        results.errors.push(def.id + ': ' + e.message);
      }
    }
    for (const id of Object.keys(PRESETS)) {
      try {
        const s = { caseId: id, primitiveId: PRESETS[id].primitive, params: P.defaultParams(PRESETS[id].primitive), cuts: [] };
        const base = P.build(PRESETS[id].primitive, s.params);
        if (PRESETS[id].plane) s.cuts.push(planeOpFromSpec(base, PRESETS[id].plane));
        if (PRESETS[id].notch) {
          const face = findPreferredFace(base, this._notchTarget());
          s.cuts.push(notchOpFromFace(face, PRESETS[id].notch));
        }
        const out = this.computeModel(s);
        const rec = testMesh(id, out.mesh);
        rec.visible = out.views.front.segments.filter(x => !x.hidden).length;
        rec.hidden = out.views.front.segments.filter(x => x.hidden).length;
        results.presets.push(rec);
      } catch (e) {
        results.errors.push(id + ': ' + e.message);
      }
    }
    const pre = document.createElement('pre');
    pre.id = 'selftest-result';
    pre.style.cssText = 'position:fixed;left:0;top:0;z-index:99999;max-width:100%;max-height:100%;overflow:auto;background:#fff;color:#111;font:11px monospace;padding:12px;white-space:pre-wrap';
    pre.textContent = JSON.stringify(results, null, 2);
    document.body.appendChild(pre);
    document.title = results.errors.length ? 'SELFTEST FAIL' : 'SELFTEST OK';
    window.__DG_TEST_RESULTS__ = results;
  };

  window.addEventListener('DOMContentLoaded', () => {
    const app = new App();
    global.__DG_APP__ = app;
  });
})(window);
