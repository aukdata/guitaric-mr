/* ===== MR (WebXR immersive-ar, Meta Quest browser): the panel floats in the room over passthrough ===== */
// The panel is one textured quad. Controllers and hands (pinch) point at it: a select on a button
// presses it, a select or squeeze on the top bar drags the panel (thumbstick: nearer / farther).
const xr = { session: null, gl: null, ref: null, quad: null, line: null, tex: null, texVersion: -1,
  pose: null, drag: null, press: new Map(), hits: new Map(), placeNext: true, lastT: 0 };
const xrActive = () => !!xr.session;
const GAZE_HOLD = 1.0; // seconds of looking that press a button
xr.gaze = { id: null, t: 0, done: false };

async function xrCheckSupport() {
  let ok = false;
  try { ok = !!navigator.xr && await navigator.xr.isSessionSupported("immersive-ar"); } catch (e) {}
  $("pMR").hidden = !ok;
}

/* ----- small vector / matrix helpers (column-major 4×4, like WebXR) ----- */
const v3 = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]],
  sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  scale: (a, k) => [a[0] * k, a[1] * k, a[2] * k],
  // rotate by a unit quaternion {x, y, z, w}
  rotq(v, q) {
    const [x, y, z] = v, { x: qx, y: qy, z: qz, w: qw } = q;
    const ix = qw * x + qy * z - qz * y, iy = qw * y + qz * x - qx * z, iz = qw * z + qx * y - qy * x, iw = -qx * x - qy * y - qz * z;
    return [ix * qw + iw * -qx + iy * -qz - iz * -qy, iy * qw + iw * -qy + iz * -qx - ix * -qz, iz * qw + iw * -qz + ix * -qy - iy * -qx];
  }
};
const p3 = p => [p.x, p.y, p.z];
function mul4(a, b) {
  const o = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
    let s = 0;
    for (let k = 0; k < 4; k++) s += a[k * 4 + r] * b[c * 4 + k];
    o[c * 4 + r] = s;
  }
  return o;
}
// the panel's rotation: yaw about y, then pitch about x
function panelAxes(pose) {
  const cy = Math.cos(pose.yaw), sy = Math.sin(pose.yaw), cp = Math.cos(pose.pitch), sp = Math.sin(pose.pitch);
  const X = [cy, 0, -sy];                       // right
  const Y = [sy * sp, cp, cy * sp];             // up
  const Z = [sy * cp, -sp, cy * cp];            // normal, toward the player
  return { X, Y, Z };
}
function panelMatrix(pose, w, h, offset = [0, 0, 0]) {
  const { X, Y, Z } = panelAxes(pose);
  const c = v3.add(pose.pos, v3.add(v3.scale(X, offset[0]), v3.add(v3.scale(Y, offset[1]), v3.scale(Z, offset[2]))));
  return new Float32Array([X[0] * w, X[1] * w, X[2] * w, 0, Y[0] * h, Y[1] * h, Y[2] * h, 0, Z[0], Z[1], Z[2], 0, c[0], c[1], c[2], 1]);
}
const panelH = () => PANEL.worldW * PANEL.h / PANEL.w;
// where a ray meets the panel: { x, y } in canvas pixels and the distance t, or null
function rayPanel(o, d, pose = xr.pose) {
  if (!pose) return null;
  const { X, Y, Z } = panelAxes(pose), dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const rel = v3.sub(o, pose.pos), dn = dot(d, Z);
  if (Math.abs(dn) < 1e-6) return null;
  const t = -dot(rel, Z) / dn;
  if (t <= 0) return null;
  const p = v3.add(rel, v3.scale(d, t)), lx = dot(p, X), ly = dot(p, Y);
  const x = (lx / PANEL.worldW + 0.5) * PANEL.w, y = (0.5 - ly / panelH()) * PANEL.h;
  if (x < 0 || y < 0 || x > PANEL.w || y > PANEL.h) return null;
  return { x, y, t, lx, ly };
}
// a panel centered at pos, turned to face the head
function facing(pos, head) {
  const dx = head[0] - pos[0], dy = head[1] - pos[1], dz = head[2] - pos[2];
  return { pos, yaw: Math.atan2(dx, dz), pitch: -Math.atan2(dy, Math.hypot(dx, dz)) * 0.9 };
}

/* ----- GL ----- */
function compile(gl, vs, fs) {
  const p = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
    gl.attachShader(p, s);
  }
  gl.bindAttribLocation(p, 0, "aPos");
  gl.linkProgram(p);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
  return p;
}
function setupGL(gl) {
  const tex = compile(gl,
    "attribute vec3 aPos; uniform mat4 uMVP; varying vec2 vUV; void main(){ vUV = vec2(aPos.x + 0.5, 0.5 - aPos.y); gl_Position = uMVP * vec4(aPos, 1.0); }",
    "precision mediump float; varying vec2 vUV; uniform sampler2D uTex; void main(){ gl_FragColor = texture2D(uTex, vUV); }");
  const col = compile(gl,
    "attribute vec3 aPos; uniform mat4 uMVP; void main(){ gl_Position = uMVP * vec4(aPos, 1.0); }",
    "precision mediump float; uniform vec4 uColor; void main(){ gl_FragColor = uColor; }");
  const quad = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, quad);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-0.5, -0.5, 0, 0.5, -0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 0]), gl.STATIC_DRAW);
  const line = gl.createBuffer();
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  xr.prog = { tex, col, texMVP: gl.getUniformLocation(tex, "uMVP"), texTex: gl.getUniformLocation(tex, "uTex"),
    colMVP: gl.getUniformLocation(col, "uMVP"), colColor: gl.getUniformLocation(col, "uColor") };
  xr.quad = quad; xr.line = line; xr.tex = t; xr.texVersion = -1;
  neckSetupGL(gl);
  xr.mips = typeof WebGL2RenderingContext !== "undefined" && gl instanceof WebGL2RenderingContext;
}

function uploadPanel(gl) {
  if (panel.dirty) panel.draw();
  if (xr.texVersion === panel.version) return;
  gl.bindTexture(gl.TEXTURE_2D, xr.tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, panel.canvas);
  // mipmaps keep the small TAB numbers steady when the panel is a little far
  if (xr.mips) { gl.generateMipmap(gl.TEXTURE_2D); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); }
  xr.texVersion = panel.version;
}

function drawColorQuad(gl, vp, m, color) {
  gl.useProgram(xr.prog.col);
  gl.uniformMatrix4fv(xr.prog.colMVP, false, mul4(vp, m));
  gl.uniform4fv(xr.prog.colColor, color);
  gl.bindBuffer(gl.ARRAY_BUFFER, xr.quad);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

/* ----- session ----- */
async function enterMR() {
  if (xr.session) return;
  ensureContext();
  // the mic is asked for here, on the page, where its permission prompt can be seen
  if (!practice.stream && !(await startMic())) return;
  let session;
  try {
    session = await navigator.xr.requestSession("immersive-ar", { optionalFeatures: ["local-floor", "hand-tracking"] });
  } catch (e) {
    setFeedback("MRを開始できませんでした（" + (e.name || "error") + "）", "ng");
    return;
  }
  const canvas = document.createElement("canvas");
  const gl = canvas.getContext("webgl2", { xrCompatible: true, alpha: true, antialias: true }) ||
    canvas.getContext("webgl", { xrCompatible: true, alpha: true, antialias: true });
  xr.gl = gl; xr.session = session;
  setupGL(gl);
  session.updateRenderState({ baseLayer: new XRWebGLLayer(session, gl, { alpha: true, antialias: true }) });
  try { xr.ref = await session.requestReferenceSpace("local-floor"); } catch (e) { xr.ref = await session.requestReferenceSpace("local"); }
  xr.placeNext = true; xr.drag = null; xr.press.clear(); xr.hits.clear();
  session.addEventListener("selectstart", e => pointerDown(e, "select"));
  session.addEventListener("selectend", e => pointerUp(e, "select"));
  session.addEventListener("squeezestart", e => pointerDown(e, "squeeze"));
  session.addEventListener("squeezeend", e => pointerUp(e, "squeeze"));
  session.addEventListener("end", () => {
    xr.session = null; xr.gl = null;
    panel.external = false;
    refresh();
  });
  panel.external = true;
  refresh();
  session.requestAnimationFrame(onFrame);
}

function xrExit() { if (xr.session) xr.session.end().catch(() => {}); }
function xrRecenter() { PANEL.worldW = 1.1; xr.placeNext = true; }

// the ray of an input source in this frame: { o, d } in the reference space
function rayOf(frame, src) {
  const pose = src.targetRaySpace && frame.getPose(src.targetRaySpace, xr.ref);
  if (!pose) return null;
  const { position: p, orientation: q } = pose.transform;
  return { o: p3(p), d: v3.rotq([0, 0, -1], q) };
}

function pointerDown(e, kind) {
  if (kind === "select" && neckSelect(e)) return;
  const ray = rayOf(e.frame, e.inputSource);
  const h = ray && rayPanel(ray.o, ray.d);
  if (!h) return;
  const what = panel.hit(h.x, h.y);
  // the top bar (or a squeeze anywhere on the panel) picks the panel up
  if (what && (what.type === "grip" || kind === "squeeze")) {
    xr.drag = { src: e.inputSource, kind, dist: h.t, lx: h.lx, ly: h.ly };
    return;
  }
  if (kind === "select" && what && (what.type === "button" || what.type === "step")) {
    xr.press.set(e.inputSource, what);
    if (what.type === "button") panel.pressed = what.id;
  }
}

function pointerUp(e, kind) {
  if (xr.drag && xr.drag.src === e.inputSource && xr.drag.kind === kind) { xr.drag = null; return; }
  if (kind !== "select") return;
  const was = xr.press.get(e.inputSource);
  xr.press.delete(e.inputSource);
  panel.pressed = null;
  if (!was) return;
  // pressed where it was let go (a pinch drifts a little: the same button, or a TAB step)
  const ray = rayOf(e.frame, e.inputSource), h = ray && rayPanel(ray.o, ray.d);
  const now = h && panel.hit(h.x, h.y);
  if (now && now.type === was.type && (now.id === was.id || was.type === "step")) panelPress(was.type === "step" ? now : was);
}

function onFrame(t, frame) {
  const session = frame.session;
  if (!xr.session) return;
  session.requestAnimationFrame(onFrame);
  const dt = Math.min(0.1, xr.lastT ? (t - xr.lastT) / 1000 : 0); xr.lastT = t;
  judgeTick();
  const viewer = frame.getViewerPose(xr.ref);
  if (!viewer) return;
  const head = p3(viewer.transform.position);
  neckUpdate(frame, dt);

  // first frame (or ⌖): in front of the eyes, a little below them, facing the player
  if (xr.placeNext) {
    const f = v3.rotq([0, 0, -1], viewer.transform.orientation), n = Math.hypot(f[0], f[2]) || 1;
    const pos = [head[0] + f[0] / n * 0.75, head[1] - 0.22, head[2] + f[2] / n * 0.75];
    xr.pose = facing(pos, head);
    xr.placeNext = false;
  }

  // dragging: the grabbed point follows the ray at its distance; the thumbstick pulls it in or pushes it away
  if (xr.drag) {
    const ray = rayOf(frame, xr.drag.src);
    if (ray) {
      const gp = xr.drag.src.gamepad;
      const stick = gp && gp.axes.length >= 4 ? gp.axes[3] : 0;
      if (Math.abs(stick) > 0.2) xr.drag.dist = Math.max(0.3, Math.min(3, xr.drag.dist - stick * dt * 0.8));
      const target = v3.add(ray.o, v3.scale(ray.d, xr.drag.dist));
      const p = facing(target, head), { X, Y } = panelAxes(p);
      p.pos = v3.sub(target, v3.add(v3.scale(X, xr.drag.lx), v3.scale(Y, xr.drag.ly)));
      xr.pose = facing(p.pos, head);
    }
  }

  // where each pointer meets the panel (hover highlight and a dot)
  let hover = null;
  xr.hits.clear();
  for (const src of session.inputSources) {
    if (neck.follow && !src.hand && src.handedness === neck.follow.hand) continue; // (fixed to the headstock)
    const ray = rayOf(frame, src);
    if (!ray) continue;
    const h = rayPanel(ray.o, ray.d);
    xr.hits.set(src, { ray, h });
    if (h) { const w = panel.hit(h.x, h.y); if (w && w.type === "button") hover = w.id; }
  }
  // looking at a button for a moment presses it (the hands stay on the guitar)
  const look = { o: head, d: v3.rotq([0, 0, -1], viewer.transform.orientation) };
  const lh = rayPanel(look.o, look.d), lw = lh && panel.hit(lh.x, lh.y);
  const gazeId = lw && lw.type === "button" ? lw.id : null;
  if (gazeId !== xr.gaze.id) xr.gaze = { id: gazeId, t: 0, done: false };
  else if (gazeId && !xr.gaze.done && (xr.gaze.t += dt) >= GAZE_HOLD) { xr.gaze.done = true; panelPress({ type: "button", id: gazeId }); }
  xr.gaze.h = lh;
  panel.hover = hover || gazeId;

  const gl = xr.gl, layer = session.renderState.baseLayer;
  uploadPanel(gl);
  gl.bindFramebuffer(gl.FRAMEBUFFER, layer.framebuffer);
  gl.clearColor(0, 0, 0, 0);
  gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  gl.enable(gl.BLEND);
  gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  gl.disable(gl.DEPTH_TEST);
  gl.disable(gl.CULL_FACE);
  gl.enableVertexAttribArray(0);
  const W = PANEL.worldW, H = panelH();
  const panelM = panelMatrix(xr.pose, W, H);
  // input level meter, just under the top bar (drawn here so the texture isn't re-sent every frame)
  const mY = 0.5 - (PA.meter[0] + PA.meter[1]) / 2 / PANEL.h, mH = (PA.meter[1] - PA.meter[0]) / PANEL.h * H;
  const mW = (PANEL.w - 48) / PANEL.w * W, lv = practice.level || 0;

  for (const view of viewer.views) {
    const vpt = layer.getViewport(view);
    gl.viewport(vpt.x, vpt.y, vpt.width, vpt.height);
    const vp = mul4(view.projectionMatrix, view.transform.inverse.matrix);
    // the panel
    gl.useProgram(xr.prog.tex);
    gl.uniformMatrix4fv(xr.prog.texMVP, false, mul4(vp, panelM));
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, xr.tex);
    gl.uniform1i(xr.prog.texTex, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, xr.quad);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    // meter
    drawColorQuad(gl, vp, panelMatrix(xr.pose, mW, mH, [0, mY * H, 0.001]), [0.16, 0.2, 0.22, 1]);
    if (lv > 0) drawColorQuad(gl, vp, panelMatrix(xr.pose, mW * lv, mH, [-mW / 2 + mW * lv / 2, mY * H, 0.002]), [0.36, 0.77, 0.54, 1]);
    // the gaze: a small dot, and the button being looked at filling up
    if (xr.gaze.h) drawColorQuad(gl, vp, panelMatrix(xr.pose, 0.006, 0.006, [xr.gaze.h.lx, xr.gaze.h.ly, 0.003]), [0.9, 0.9, 0.9, 0.9]);
    const gb = xr.gaze.id && !xr.gaze.done && xr.gaze.t > 0.15 && panel.buttons.find(b => b.id === xr.gaze.id);
    if (gb) {
      const k = Math.min(1, xr.gaze.t / GAZE_HOLD), bw = gb.w / PANEL.w * W, bh = gb.h / PANEL.h * H * k;
      const cx = (gb.x + gb.w / 2) / PANEL.w * W - W / 2, by = H / 2 - (gb.y + gb.h) / PANEL.h * H;
      drawColorQuad(gl, vp, panelMatrix(xr.pose, bw, bh, [cx, by + bh / 2, 0.002]), [0.04, 0.24, 0.4, 0.4]);
    }
    neckDraw(gl, vp, head);
    // pointers: a thin ray and a dot where it meets the panel
    for (const { ray, h } of xr.hits.values()) {
      const len = h ? h.t : 0.6, end = v3.add(ray.o, v3.scale(ray.d, len));
      gl.useProgram(xr.prog.col);
      gl.uniformMatrix4fv(xr.prog.colMVP, false, vp);
      gl.uniform4fv(xr.prog.colColor, [0.3, 0.4, 0.5, 0.5]);
      gl.bindBuffer(gl.ARRAY_BUFFER, xr.line);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([...ray.o, ...end]), gl.DYNAMIC_DRAW);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.LINES, 0, 2);
      if (h) drawColorQuad(gl, vp, panelMatrix(xr.pose, 0.012, 0.012, [h.lx, h.ly, 0.003]), [0.1, 0.6, 1, 1]);
    }
  }
}
