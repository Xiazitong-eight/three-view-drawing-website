/* ============================================================
   Orbit camera with smooth presets
   ============================================================ */
(function (global) {
  'use strict';
  const DG = global.DG;
  const U = DG.util;
  const { clamp, lerp, vadd, vsub, vmul, vdot, vcross, vnorm } = U;

  const PRESETS = {
    iso: { yaw: 22, pitch: 18 },
    front: { yaw: 0, pitch: 1.5 },
    top: { yaw: 0, pitch: 88 },
    left: { yaw: -90, pitch: 1.5 },
    right: { yaw: 90, pitch: 1.5 }
  };

  function OrbitCamera() {
    this.target = [0, 0, 0];
    this.yaw = 22 * U.DEG;
    this.pitch = 18 * U.DEG;
    this.radius = 8.2;
    this.fov = 34 * U.DEG;
    this.near = 0.1;
    this.far = 80;
    this.aspect = 1;
    this.viewW = 1;
    this.viewH = 1;
    this.eye = [0, 0, 8];
    this.right = [1, 0, 0];
    this.up = [0, 1, 0];
    this.forward = [0, 0, -1];
    this.targetYaw = this.yaw;
    this.targetPitch = this.pitch;
    this.targetRadius = this.radius;
    this.tween = null;
    this.autoRotate = false;
    this.autoSpeed = 8 * U.DEG;
    this.dirty = true;
  }

  OrbitCamera.prototype.update = function (dt) {
    if (this.tween) {
      this.tween.t += dt;
      const raw = clamp(this.tween.t / this.tween.duration, 0, 1);
      const k = U.easeInOutCubic(raw);
      this.yaw = lerp(this.tween.fromYaw, this.tween.toYaw, k);
      this.pitch = lerp(this.tween.fromPitch, this.tween.toPitch, k);
      this.radius = lerp(this.tween.fromRadius, this.tween.toRadius, k);
      if (raw >= 1) this.tween = null;
      this.dirty = true;
    } else {
      this.yaw = lerp(this.yaw, this.targetYaw, Math.min(1, dt * 14));
      this.pitch = lerp(this.pitch, this.targetPitch, Math.min(1, dt * 14));
      this.radius = lerp(this.radius, this.targetRadius, Math.min(1, dt * 12));
    }
    if (this.autoRotate && !this.tween) {
      this.yaw += this.autoSpeed * dt;
      this.targetYaw = this.yaw;
      this.dirty = true;
    }
    this.computeBasis();
  };

  OrbitCamera.prototype.computeBasis = function () {
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    this.eye = [
      this.target[0] + this.radius * cp * Math.sin(this.yaw),
      this.target[1] + this.radius * sp,
      this.target[2] + this.radius * cp * Math.cos(this.yaw)
    ];
    this.forward = vnorm(vsub(this.target, this.eye));
    this.right = vnorm(vcross(this.forward, [0, 1, 0]));
    if (U.vlen(this.right) < 0.3) this.right = [1, 0, 0];
    this.up = vnorm(vcross(this.right, this.forward));
    this.focal = 1 / Math.tan(this.fov / 2);
  };

  OrbitCamera.prototype.setViewport = function (w, h) {
    this.viewW = w;
    this.viewH = h;
    this.aspect = w / Math.max(1, h);
    this.focal = 1 / Math.tan(this.fov / 2);
    this.dirty = true;
  };

  OrbitCamera.prototype.project = function (p) {
    const rx = p[0] - this.eye[0], ry = p[1] - this.eye[1], rz = p[2] - this.eye[2];
    const depth = rx * this.forward[0] + ry * this.forward[1] + rz * this.forward[2];
    if (depth <= 0.001) return null;
    const cx = rx * this.right[0] + ry * this.right[1] + rz * this.right[2];
    const cy = rx * this.up[0] + ry * this.up[1] + rz * this.up[2];
    const scale = this.focal / depth;
    const sx = (cx * scale / this.aspect * 0.5 + 0.5) * this.viewW;
    const sy = (1 - (cy * scale * 0.5 + 0.5)) * this.viewH;
    return { x: sx, y: sy, depth, scale: scale * this.viewH * 0.5 };
  };

  OrbitCamera.prototype.projectRaw = function (p) {
    const rx = p[0] - this.eye[0], ry = p[1] - this.eye[1], rz = p[2] - this.eye[2];
    const depth = rx * this.forward[0] + ry * this.forward[1] + rz * this.forward[2];
    const cx = rx * this.right[0] + ry * this.right[1] + rz * this.right[2];
    const cy = rx * this.up[0] + ry * this.up[1] + rz * this.up[2];
    const scale = this.focal / Math.max(depth, 0.001);
    return {
      x: (cx * scale / this.aspect * 0.5 + 0.5) * this.viewW,
      y: (1 - (cy * scale * 0.5 + 0.5)) * this.viewH,
      depth, scale
    };
  };

  OrbitCamera.prototype.screenRay = function (sx, sy) {
    const nx = (sx / this.viewW) * 2 - 1;
    const ny = 1 - (sy / this.viewH) * 2;
    const th = Math.tan(this.fov / 2);
    const dir = vnorm(vadd(this.forward, vadd(
      vmul(this.right, nx * th * this.aspect),
      vmul(this.up, ny * th)
    )));
    return { origin: this.eye.slice(), dir };
  };

  OrbitCamera.prototype.orbit = function (dx, dy) {
    this.tween = null;
    this.targetYaw -= dx * 0.0075;
    this.targetPitch = clamp(this.targetPitch + dy * 0.0075, -1.35, 1.48);
    this.yaw = this.targetYaw;
    this.pitch = this.targetPitch;
    this.dirty = true;
  };

  OrbitCamera.prototype.pan = function (dx, dy) {
    this.tween = null;
    const scale = this.radius * 0.0016;
    this.target = vadd(this.target, vadd(vmul(this.right, -dx * scale), vmul(this.up, dy * scale)));
    this.dirty = true;
  };

  OrbitCamera.prototype.zoom = function (delta) {
    this.tween = null;
    this.targetRadius = clamp(this.targetRadius * Math.pow(1.0015, delta), 2.0, 26);
    this.dirty = true;
  };

  OrbitCamera.prototype.animateTo = function (name, duration = 0.7) {
    const p = PRESETS[name] || PRESETS.iso;
    let toYaw = p.yaw * U.DEG;
    // choose the equivalent angle nearest to current yaw
    while (toYaw - this.yaw > Math.PI) toYaw -= U.TAU;
    while (toYaw - this.yaw < -Math.PI) toYaw += U.TAU;
    this.tween = {
      t: 0, duration,
      fromYaw: this.yaw, toYaw,
      fromPitch: this.pitch, toPitch: p.pitch * U.DEG,
      fromRadius: this.radius, toRadius: this.targetRadius
    };
  };

  OrbitCamera.prototype.frame = function (mesh, instant) {
    if (!mesh || !mesh.bounds) return;
    const b = mesh.bounds;
    const maxDim = Math.max(b.size[0], b.size[1], b.size[2], 1);
    this.target = b.center.slice();
    this.targetRadius = Math.max(8.0, maxDim * 4.4);
    if (instant) {
      this.radius = this.targetRadius;
      this.tween = null;
      this.computeBasis();
    }
    this.dirty = true;
  };

  OrbitCamera.prototype.resetView = function () {
    this.autoRotate = false;
    this.animateTo('iso', 0.65);
  };

  DG.OrbitCamera = OrbitCamera;
  DG.CAMERA_PRESETS = PRESETS;
})(window);
