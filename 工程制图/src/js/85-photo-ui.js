/* ============================================================
   Photo wizard UI
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;

  const VIEWS = ['front', 'top', 'left'];
  const MASK_W = 300;

  function PhotoUI(app) {
    this.app = app;
    this.el = {};
    this.image = null;
    this.imgBox = null;
    this.splitX = 0.5;
    this.splitY = 0.5;
    this.currentView = 'front';
    this.masks = { front: null, top: null, left: null };
    this.threshold = 150;
    this.dilate = 1;
    this.brushMode = 'add';
    this.brushSize = 10;
    this.painting = null;
    this.step = 'upload';
    this._bind();
  }

  PhotoUI.prototype._q = function (sel) { return document.querySelector(sel); };

  PhotoUI.prototype._bind = function () {
    const e = this.el;
    e.modal = document.getElementById('photoModal');
    e.file = document.getElementById('photoFile');
    e.choose = document.getElementById('photoChooseBtn');
    e.uploadStep = document.getElementById('photoUploadStep');
    e.cropStep = document.getElementById('photoCropStep');
    e.maskStep = document.getElementById('photoMaskStep');
    e.photoCanvas = document.getElementById('photoCanvas');
    e.splitX = document.getElementById('photoSplitX');
    e.splitXOut = document.getElementById('photoSplitXOut');
    e.splitY = document.getElementById('photoSplitY');
    e.splitYOut = document.getElementById('photoSplitYOut');
    e.autoSplit = document.getElementById('photoAutoSplitBtn');
    e.detect = document.getElementById('photoDetectBtn');
    e.backUpload = document.getElementById('photoBackUpload');
    e.cropViews = document.getElementById('photoCropViews');
    e.cropHint = document.getElementById('photoCropHint');
    e.threshold = document.getElementById('photoThreshold');
    e.dilate = document.getElementById('photoDilate');
    e.redetect = document.getElementById('photoRedetectBtn');
    e.brushMode = document.getElementById('photoBrushMode');
    e.brushSize = document.getElementById('photoBrushSize');
    e.generate = document.getElementById('photoGenerateBtn');
    e.newImage = document.getElementById('photoNewImage');
    e.maskHint = document.getElementById('photoMaskHint');
    e.pills = document.querySelectorAll('[data-step-pill]');

    e.choose.addEventListener('click', () => e.file.click());
    e.file.addEventListener('change', () => this._loadFile());
    e.splitX.addEventListener('input', () => {
      this.splitX = Number(e.splitX.value) / 100;
      e.splitXOut.textContent = e.splitX.value + '%';
      this._drawImage();
    });
    e.splitY.addEventListener('input', () => {
      this.splitY = Number(e.splitY.value) / 100;
      e.splitYOut.textContent = e.splitY.value + '%';
      this._drawImage();
    });
    e.autoSplit.addEventListener('click', () => {
      e.splitX.value = 50; e.splitY.value = 50;
      this.splitX = this.splitY = 0.5;
      e.splitXOut.textContent = '50%'; e.splitYOut.textContent = '50%';
      this._drawImage();
    });
    e.cropViews.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      this.currentView = btn.dataset.cropView;
      e.cropViews.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
      this._drawImage();
    });
    e.detect.addEventListener('click', () => this._detect());
    e.backUpload.addEventListener('click', () => this._resetToUpload());
    e.threshold.addEventListener('input', () => { this.threshold = Number(e.threshold.value); });
    e.dilate.addEventListener('input', () => { this.dilate = Number(e.dilate.value); });
    e.redetect.addEventListener('click', () => this._detect(true));
    e.brushMode.addEventListener('click', ev => {
      const btn = ev.target.closest('button');
      if (!btn) return;
      this.brushMode = btn.dataset.brush;
      e.brushMode.querySelectorAll('button').forEach(b => b.classList.toggle('active', b === btn));
    });
    e.brushSize.addEventListener('input', () => { this.brushSize = Number(e.brushSize.value); });
    e.generate.addEventListener('click', () => this._generate());
    e.newImage.addEventListener('click', () => this._resetToUpload());
    document.querySelectorAll('[data-missing]').forEach(cb => {
      cb.addEventListener('change', () => {
        const id = cb.dataset.missing;
        if (this.masks[id]) this.masks[id].missing = cb.checked;
        this._drawMask(id);
        this._refreshMaskHint();
      });
    });
    document.querySelectorAll('[data-mask-canvas]').forEach(canvas => {
      const id = canvas.dataset.maskCanvas;
      canvas.addEventListener('pointerdown', ev => this._paintStart(id, ev));
      canvas.addEventListener('pointermove', ev => this._paintMove(id, ev));
      canvas.addEventListener('pointerup', ev => this._paintEnd(id, ev));
      canvas.addEventListener('pointerleave', ev => this._paintEnd(id, ev));
    });
    document.addEventListener('keydown', ev => {
      if (ev.key === 'Escape' && !e.modal.hidden) this.close();
    });
  };

  PhotoUI.prototype.open = function () {
    this.el.modal.hidden = false;
    if (this.image) {
      this._showStep(this.masks.front || this.masks.top || this.masks.left ? 'mask' : 'crop');
    } else {
      this._showStep('upload');
    }
  };

  PhotoUI.prototype.close = function () {
    this.el.modal.hidden = true;
    this.painting = null;
  };

  PhotoUI.prototype._showStep = function (step) {
    this.step = step;
    this.el.uploadStep.hidden = step !== 'upload';
    this.el.cropStep.hidden = step !== 'crop';
    this.el.maskStep.hidden = step !== 'mask';
    const map = { upload: 0, crop: 1, mask: 2, build: 3 };
    this.el.pills.forEach((p, i) => p.classList.toggle('active', i === map[step]));
  };

  PhotoUI.prototype._resetToUpload = function () {
    this.image = null;
    this.masks = { front: null, top: null, left: null };
    this._showStep('upload');
    this.el.file.value = '';
  };

  PhotoUI.prototype._loadFile = function () {
    const file = this.el.file.files && this.el.file.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        this.image = img;
        this.masks = { front: null, top: null, left: null };
        this._drawImage();
        this._showStep('crop');
        this.app.toast('照片已载入，调整分栏后识别轮廓');
      };
      img.onerror = () => this.app.toast('图片读取失败，请换一张');
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  };

  PhotoUI.prototype._layout = function () {
    const c = this.el.photoCanvas;
    const W = 900, H = 560;
    c.width = W; c.height = H;
    const img = this.image;
    const scale = Math.min((W - 20) / img.naturalWidth, (H - 20) / img.naturalHeight);
    const w = img.naturalWidth * scale, h = img.naturalHeight * scale;
    this.imgBox = { x: (W - w) / 2, y: (H - h) / 2, w, h };
    return { W, H };
  };

  PhotoUI.prototype._drawImage = function () {
    if (!this.image) return;
    const c = this.el.photoCanvas;
    const { W, H } = this._layout();
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#eef1f2';
    ctx.fillRect(0, 0, W, H);
    ctx.drawImage(this.image, this.imgBox.x, this.imgBox.y, this.imgBox.w, this.imgBox.h);
    const b = this.imgBox;
    const boxes = this._boxes();
    for (const id of VIEWS) {
      const box = boxes[id];
      const active = id === this.currentView;
      ctx.fillStyle = active ? 'rgba(223,99,60,.10)' : 'rgba(47,127,121,.045)';
      ctx.fillRect(box.x, box.y, box.w, box.h);
      ctx.strokeStyle = active ? '#df633c' : 'rgba(47,127,121,.65)';
      ctx.lineWidth = active ? 2.4 : 1.2;
      ctx.setLineDash(active ? [] : [6, 4]);
      ctx.strokeRect(box.x + 1, box.y + 1, box.w - 2, box.h - 2);
      ctx.setLineDash([]);
      const label = id === 'front' ? '主视图' : id === 'top' ? '俯视图' : '左视图';
      ctx.fillStyle = active ? '#df633c' : 'rgba(35,95,90,.85)';
      ctx.font = '600 13px "Microsoft YaHei", sans-serif';
      ctx.fillText(label, box.x + 8, box.y + 20);
    }
    this.el.cropHint.textContent = '当前：' +
      (this.currentView === 'front' ? '主视图（左上）' : this.currentView === 'top' ? '俯视图（左下）' : '左视图（右上）') +
      '。拖动分栏滑杆可调整三个框的位置。';
  };

  PhotoUI.prototype._boxes = function () {
    const b = this.imgBox;
    const mx = b.x + b.w * this.splitX;
    const my = b.y + b.h * this.splitY;
    return {
      front: { x: b.x, y: b.y, w: mx - b.x, h: my - b.y },
      left: { x: mx, y: b.y, w: b.x + b.w - mx, h: my - b.y },
      top: { x: b.x, y: my, w: mx - b.x, h: b.y + b.h - my }
    };
  };

  PhotoUI.prototype._detect = function (redetect) {
    if (!this.image) return;
    if (redetect) this.app.toast('重新识别会覆盖手动画笔');
    const boxes = this._boxes();
    const t = Number(this.el.threshold.value);
    const d = Number(this.el.dilate.value);
    this.threshold = t; this.dilate = d;
    for (const id of VIEWS) {
      if (this.masks[id] && this.masks[id].missing) continue;
      const box = boxes[id];
      const mw = MASK_W;
      const mh = U.clamp(Math.round(mw * box.h / Math.max(1, box.w)), 70, 380);
      const tmp = document.createElement('canvas');
      tmp.width = mw; tmp.height = mh;
      const tctx = tmp.getContext('2d', { willReadFrequently: true });
      tctx.fillStyle = '#fff'; tctx.fillRect(0, 0, mw, mh);
      const sx = (box.x - this.imgBox.x) / this.imgBox.w * this.image.naturalWidth;
      const sy = (box.y - this.imgBox.y) / this.imgBox.h * this.image.naturalHeight;
      const sw = box.w / this.imgBox.w * this.image.naturalWidth;
      const sh = box.h / this.imgBox.h * this.image.naturalHeight;
      tctx.drawImage(this.image, sx, sy, sw, sh, 0, 0, mw, mh);
      const imgData = tctx.getImageData(0, 0, mw, mh);
      const res = DG.photo.autoMask(imgData, mw, mh, t, d);
      const mask = res.mask;
      const bounds = DG.photo.maskBounds(mask, mw, mh);
      this.masks[id] = {
        w: mw, h: mh, mask, preview: tmp,
        missing: this.masks[id] ? !!this.masks[id].missing : false,
        empty: !bounds || bounds.count < Math.max(20, mw * mh * 0.02)
      };
      this._drawMask(id);
    }
    this._showStep('mask');
    this._refreshMaskHint();
  };

  PhotoUI.prototype._drawMask = function (id) {
    const st = this.masks[id];
    const canvas = document.querySelector(`[data-mask-canvas="${id}"]`);
    if (!canvas) return;
    if (!st) {
      const c = canvas.getContext('2d');
      c.clearRect(0, 0, canvas.width, canvas.height);
      return;
    }
    canvas.width = st.w; canvas.height = st.h;
    const ctx = canvas.getContext('2d');
    if (st.preview) ctx.drawImage(st.preview, 0, 0);
    else { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, st.w, st.h); }
    if (st.missing) {
      ctx.fillStyle = 'rgba(255,255,255,.7)';
      ctx.fillRect(0, 0, st.w, st.h);
      ctx.fillStyle = 'rgba(120,110,95,.7)';
      ctx.font = '16px "Microsoft YaHei", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText('此视图缺失', st.w / 2, st.h / 2);
      return;
    }
    if (!st.mask) return;
    ctx.fillStyle = 'rgba(44,170,155,.55)';
    const data = ctx.getImageData(0, 0, st.w, st.h);
    for (let i = 0; i < st.w * st.h; i++) {
      if (st.mask[i]) {
        data.data[i * 4] = 50;
        data.data[i * 4 + 1] = 170;
        data.data[i * 4 + 2] = 155;
        data.data[i * 4 + 3] = Math.max(100, data.data[i * 4 + 3]);
      }
    }
    ctx.putImageData(data, 0, 0);
  };

  PhotoUI.prototype._refreshMaskHint = function () {
    const missing = VIEWS.filter(id => this.masks[id] && this.masks[id].missing).length;
    const valid = VIEWS.filter(id => {
      const st = this.masks[id];
      return st && !st.missing && !st.empty;
    });
    const bits = [];
    if (missing) bits.push(`已标记 ${missing} 个缺失视图，将用其余视图推断`);
    if (valid.length < 2) bits.push('至少需要两个有效视图；请补画轮廓或取消缺失');
    else bits.push('轮廓数量足够，可以生成。绿色区域代表实体投影');
    this.el.maskHint.textContent = bits.join(' · ');
  };

  PhotoUI.prototype._paintStart = function (id, ev) {
    const st = this.masks[id];
    if (!st || st.missing) return;
    this.painting = { id, last: this._maskPos(id, ev) };
    this._paintAt(id, this.painting.last);
    this._drawMask(id);
    ev.preventDefault();
  };

  PhotoUI.prototype._paintMove = function (id, ev) {
    if (!this.painting || this.painting.id !== id) return;
    const p = this._maskPos(id, ev);
    this._paintAt(id, p);
    this._drawMask(id);
    this.painting.last = p;
    ev.preventDefault();
  };

  PhotoUI.prototype._paintEnd = function () {
    this.painting = null;
  };

  PhotoUI.prototype._maskPos = function (id, ev) {
    const canvas = document.querySelector(`[data-mask-canvas="${id}"]`);
    const rect = canvas.getBoundingClientRect();
    const st = this.masks[id];
    return {
      x: (ev.clientX - rect.left) / rect.width * st.w,
      y: (ev.clientY - rect.top) / rect.height * st.h
    };
  };

  PhotoUI.prototype._paintAt = function (id, p) {
    const st = this.masks[id];
    if (!st) return;
    const r = this.brushSize;
    const val = this.brushMode === 'add' ? 1 : 0;
    const x0 = Math.max(0, Math.floor(p.x - r)), x1 = Math.min(st.w - 1, Math.ceil(p.x + r));
    const y0 = Math.max(0, Math.floor(p.y - r)), y1 = Math.min(st.h - 1, Math.ceil(p.y + r));
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - p.x, dy = y - p.y;
        if (dx * dx + dy * dy <= r * r) st.mask[y * st.w + x] = val;
      }
    }
    const b = DG.photo.maskBounds(st.mask, st.w, st.h);
    st.empty = !b || b.count < 20;
    this._refreshMaskHint();
  };

  PhotoUI.prototype._generate = function () {
    const valid = VIEWS.filter(id => {
      const st = this.masks[id];
      return st && !st.missing && !st.empty;
    });
    if (valid.length < 2) {
      this.el.maskHint.textContent = '至少需要两个视图：取消一个“缺失”或补画轮廓。';
      return;
    }
    try {
      const mesh = DG.photo.reconstruct(this.masks);
      this.app.setPhotoMesh(mesh);
      this.close();
    } catch (err) {
      console.error(err);
      this.el.maskHint.textContent = '生成失败：' + (err.message || '轮廓无法匹配，请检查框选和补线');
    }
  };

  DG.PhotoUI = PhotoUI;
})(window);
