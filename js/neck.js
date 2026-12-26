/* ===== the real guitar's neck in MR: where to press, drawn on the actual frets ===== */
// Calibration: the right index fingertip (hand tracking) or the controller's tip touches three points,
// each taken when held still for a moment (or at once with the trigger): the nut at the 6th string, the nut
// at the 1st string, and the 12th fret at the 6th string. From them: the neck's direction, the scale length
// (the 12th fret is half of it), the nut width, and the fretboard's face.
// A controller fixed to the headstock (within 30 cm of the nut when calibration ends) carries the neck
// with it from then on, and is remembered for the next time; otherwise the neck stays where it was measured.
ICONS.guitar = '<path d="m11.9 12.1 4.514-4.514"/><path d="M20.1 2.3a1 1 0 0 0-1.4 0l-1.114 1.114A2 2 0 0 0 17 4.828v1.344a2 2 0 0 1-.586 1.414A2 2 0 0 1 17.828 7h1.344a2 2 0 0 0 1.414-.586L21.7 5.3a1 1 0 0 0 0-1.4z"/><path d="m6 16 2 2"/><path d="M8.23 9.85A3 3 0 0 1 11 8a5 5 0 0 1 5 5 3 3 0 0 1-1.85 2.77l-.92.38A2 2 0 0 0 12 18a4 4 0 0 1-4 4 6 6 0 0 1-6-6 4 4 0 0 1 4-4 2 2 0 0 0 1.85-1.23z"/>';

const NECK_KEY = "guitaricmr.neck";
const CAL_POINTS = ["ナット・6弦", "ナット・1弦", "12フレット・6弦"];
const CAL_HOLD = 1.0, CAL_STILL = 0.008; // seconds held, meters of wobble allowed
const NECK_SPREAD = 0.36; // string spread grows by this × (distance from the nut / scale length)

const neck = { frame: null, follow: null, cal: null, tip: null, glyphs: null, lines: null, prog: null };

const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm3 = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const qconj = q => ({ x: -q.x, y: -q.y, z: -q.z, w: q.w });

// where a note goes on the neck: string s (1..6), at distance x from the nut along the neck
function neckPoint(f, s, x, lift = 0) {
  const width = f.w0 * (1 + NECK_SPREAD * x / f.L), frac = (6 - s) / 5;
  return v3.add(f.o, v3.add(v3.scale(f.u, x), v3.add(v3.scale(f.v, f.w0 / 2 + (frac - 0.5) * width), v3.scale(f.n, lift))));
}
const fretWire = (f, k) => f.L * (1 - Math.pow(2, -k / 12));
// a fretted note sits just behind its fret wire; an open string just behind the nut
const noteX = (f, fret) => (fret === 0 ? -0.014 : fretWire(f, fret) - 0.3 * (fretWire(f, fret) - fretWire(f, fret - 1)));

/* ----- calibration ----- */
function neckStartCal() {
  if (neck.cal) { neck.cal = null; refresh(); return; }
  neck.cal = { k: 0, pts: [], still: null };
  refresh();
}
const neckCalLabel = () => (neck.cal ? `位置合わせ ${neck.cal.k + 1}/3：${CAL_POINTS[neck.cal.k]}` : "");

// the tip that points: the right hand's index fingertip or the right controller (else the other side)
function pointerTip(frame) {
  const srcs = [...frame.session.inputSources].filter(s => !neck.follow || s.handedness !== neck.follow.hand || s.hand);
  srcs.sort((a, b) => (b.handedness === "right") - (a.handedness === "right"));
  for (const src of srcs) {
    if (src.hand) {
      const j = src.hand.get("index-finger-tip"), p = j && frame.getJointPose && frame.getJointPose(j, xr.ref);
      if (p) return { src, p: p3(p.transform.position) };
    } else if (src.targetRaySpace) {
      const p = frame.getPose(src.targetRaySpace, xr.ref);
      if (p) return { src, p: p3(p.transform.position) };
    }
  }
  return null;
}

function calTake(p, frame) {
  const cal = neck.cal;
  cal.pts.push(p); cal.still = null;
  if (ctx) clickTone(ctx.currentTime + 0.01, 1, ctx.destination);
  if (++cal.k < 3) { refresh(); return; }
  neck.cal = null;
  const [p0, p1, p2] = cal.pts;
  const u = norm3(v3.sub(p2, p0)), L = 2 * Math.hypot(...v3.sub(p2, p0));
  const a = v3.sub(p1, p0), aPerp = v3.sub(a, v3.scale(u, dot3(a, u))), w0 = Math.hypot(...aPerp);
  if (L < 0.3 || L > 0.9 || w0 < 0.02 || w0 > 0.08) { setFeedback("位置合わせをやり直してください", "ng"); return; }
  const v = norm3(aPerp);
  let n = norm3(cross3(u, v));
  // the fretboard's face looks toward the player
  const viewer = frame.getViewerPose(xr.ref);
  if (viewer && dot3(n, v3.sub(p3(viewer.transform.position), p0)) < 0) n = v3.scale(n, -1);
  neck.frame = { o: p0, u, v, n, w0, L };
  // a controller near the nut is taken to be fixed to the headstock
  neck.follow = null;
  for (const src of frame.session.inputSources) {
    if (src.hand || !src.gripSpace) continue;
    const gp = frame.getPose(src.gripSpace, xr.ref);
    if (!gp || Math.hypot(...v3.sub(p3(gp.transform.position), p0)) > 0.3) continue;
    if (neck.tip && neck.tip.src === src) continue; // (the one that pointed)
    const c = p3(gp.transform.position), qi = qconj(gp.transform.orientation);
    const loc = d => v3.rotq(d, qi);
    neck.follow = { hand: src.handedness, local: { o: loc(v3.sub(p0, c)), u: loc(u), v: loc(v), n: loc(n) }, w0, L };
    try { localStorage.setItem(NECK_KEY, JSON.stringify(neck.follow)); } catch (e) {}
    break;
  }
  if (!neck.follow) { try { localStorage.removeItem(NECK_KEY); } catch (e) {} }
  placePanelOverNeck(viewer);
  setFeedback("", "");
}

// a select (trigger) while calibrating takes the point at once; true when it was used
function neckSelect(e) {
  if (!neck.cal || !neck.tip || e.inputSource !== neck.tip.src || e.inputSource.hand) return false;
  calTake(neck.tip.p, e.frame);
  return true;
}

/* ----- every frame ----- */
function neckUpdate(frame, dt) {
  neck.tip = pointerTip(frame);
  // following the controller on the headstock
  if (neck.follow) {
    const src = [...frame.session.inputSources].find(s => !s.hand && s.handedness === neck.follow.hand && s.gripSpace);
    const gp = src && frame.getPose(src.gripSpace, xr.ref);
    if (gp) {
      const c = p3(gp.transform.position), q = gp.transform.orientation, l = neck.follow.local, w = d => v3.rotq(d, q);
      neck.frame = { o: v3.add(c, w(l.o)), u: w(l.u), v: w(l.v), n: w(l.n), w0: neck.follow.w0, L: neck.follow.L };
    }
  }
  const cal = neck.cal;
  if (!cal || !neck.tip) return;
  const p = neck.tip.p;
  if (!cal.still || Math.hypot(...v3.sub(p, cal.still.p)) > CAL_STILL) cal.still = { p, t: 0 };
  else if ((cal.still.t += dt) >= CAL_HOLD) calTake(cal.still.p, frame);
}

// the panel just above the neck, smaller, facing the player
function placePanelOverNeck(viewer) {
  const f = neck.frame;
  if (!f || !viewer) return;
  const head = p3(viewer.transform.position);
  PANEL.worldW = 0.72;
  const mid = neckPoint(f, 3.5, fretWire(f, 6));
  xr.pose = facing(v3.add(mid, [0, 0.2 + panelH() / 2, 0]), head);
}

/* ----- drawing ----- */
function neckSetupGL(gl) {
  // white glyphs: disc, ring, cross
  const cv = document.createElement("canvas"); cv.width = 384; cv.height = 128;
  const g = cv.getContext("2d");
  g.fillStyle = g.strokeStyle = "#fff";
  g.beginPath(); g.arc(64, 64, 56, 0, 7); g.fill();
  g.lineWidth = 16; g.beginPath(); g.arc(192, 64, 50, 0, 7); g.stroke();
  g.lineWidth = 18; g.lineCap = "round"; g.beginPath(); g.moveTo(276, 20); g.lineTo(364, 108); g.moveTo(364, 20); g.lineTo(276, 108); g.stroke();
  const t = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cv);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  const prog = compile(gl,
    "attribute vec3 aPos; uniform mat4 uMVP; uniform float uCell; varying vec2 vUV; void main(){ vUV = vec2((aPos.x + 0.5 + uCell) / 3.0, 0.5 - aPos.y); gl_Position = uMVP * vec4(aPos, 1.0); }",
    "precision mediump float; varying vec2 vUV; uniform sampler2D uTex; uniform vec4 uColor; void main(){ gl_FragColor = uColor * texture2D(uTex, vUV).a; }");
  neck.glyphs = { t, prog, mvp: gl.getUniformLocation(prog, "uMVP"), cell: gl.getUniformLocation(prog, "uCell"),
    tex: gl.getUniformLocation(prog, "uTex"), color: gl.getUniformLocation(prog, "uColor") };
  neck.lines = gl.createBuffer();
}

const GLYPH = { disc: 0, ring: 1, cross: 2 };
// a glyph at p, size s meters, turned to the head; color premultiplied below
function drawGlyph(gl, vp, head, p, s, cell, rgba) {
  const z = norm3(v3.sub(head, p)), x = norm3(cross3([0, 1, 0], z)), y = cross3(z, x);
  const m = new Float32Array([x[0] * s, x[1] * s, x[2] * s, 0, y[0] * s, y[1] * s, y[2] * s, 0, z[0], z[1], z[2], 0, p[0], p[1], p[2], 1]);
  const G = neck.glyphs, a = rgba[3];
  gl.useProgram(G.prog);
  gl.uniformMatrix4fv(G.mvp, false, mul4(vp, m));
  gl.uniform1f(G.cell, cell);
  gl.uniform4fv(G.color, [rgba[0] * a, rgba[1] * a, rgba[2] * a, a]);
  gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, G.t); gl.uniform1i(G.tex, 0);
  gl.bindBuffer(gl.ARRAY_BUFFER, xr.quad);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
}

const C_NOW = [0.1, 0.6, 1, 1], C_NEXT = [0.85, 0.9, 0.92, 0.85], C_LATER = [0.85, 0.9, 0.92, 0.45], C_MUTE = [0.9, 0.45, 0.45, 1];

// the steps to show on the neck: the one to play now and the next two with notes
function neckSteps() {
  const steps = practice.song ? practice.song.steps : [];
  const k = model.sources.length ? model.cur : practice.idx;
  if (k >= steps.length) return [];
  const out = [steps[k]];
  for (let j = k + 1; j < steps.length && out.length < 3; j++) if (steps[j].notes.length) out.push(steps[j]);
  return out;
}

function neckDraw(gl, vp, head) {
  // the calibration tip: a dot that fills as it is held still
  if (neck.cal && neck.tip) {
    const hold = neck.cal.still ? Math.min(1, neck.cal.still.t / CAL_HOLD) : 0;
    drawGlyph(gl, vp, head, neck.tip.p, 0.012, GLYPH.ring, [1, 0.8, 0.3, 1]);
    if (hold > 0) drawGlyph(gl, vp, head, neck.tip.p, 0.012 * hold, GLYPH.disc, [1, 0.8, 0.3, 1]);
    for (const p of neck.cal.pts) drawGlyph(gl, vp, head, p, 0.01, GLYPH.disc, [0.36, 0.77, 0.54, 1]);
  }
  const f = neck.frame;
  if (!f || neck.cal) return;
  // faint fret wires 0..15, so a slipped calibration shows at a glance
  const pts = [];
  for (let k = 0; k <= 15; k++) { const x = fretWire(f, k); pts.push(...neckPoint(f, 6, x, 0.002), ...neckPoint(f, 1, x, 0.002)); }
  gl.useProgram(xr.prog.col);
  gl.uniformMatrix4fv(xr.prog.colMVP, false, vp);
  gl.uniform4fv(xr.prog.colColor, [0.25, 0.25, 0.25, 0.25]);
  gl.bindBuffer(gl.ARRAY_BUFFER, neck.lines);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(pts), gl.DYNAMIC_DRAW);
  gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 0, 0);
  gl.drawArrays(gl.LINES, 0, pts.length / 3);
  // later steps first, raised off the board (they come down as they become current)
  const shown = neckSteps();
  for (let k = shown.length - 1; k >= 0; k--) {
    const st = shown[k];
    if (st.brush) continue;
    const lift = [0.006, 0.022, 0.038][k], size = [0.017, 0.014, 0.011][k], color = [C_NOW, C_NEXT, C_LATER][k];
    for (const n of st.notes) {
      const fret = n[1], p = neckPoint(f, n[0], noteX(f, fret), lift);
      drawGlyph(gl, vp, head, p, size, k === 0 && fret > 0 ? GLYPH.disc : GLYPH.ring, color);
    }
    if (k === 0) {
      const muted = new Set(st.mute || []);
      if (st.chord) for (let s = 1; s <= 6; s++) if (!st.notes.some(n => n[0] === s)) muted.add(s);
      for (const s of muted) drawGlyph(gl, vp, head, neckPoint(f, s, -0.014, lift), 0.012, GLYPH.cross, C_MUTE);
    }
  }
}

// a remembered headstock controller: the neck is back as soon as that controller is seen
try { const saved = JSON.parse(localStorage.getItem(NECK_KEY) || "null"); if (saved && saved.local) neck.follow = saved; } catch (e) {}
