/* ===== the practice panel: one canvas, shown on the page and on a plane in MR ===== */
// Everything the player needs while holding the guitar: the TAB around the current step (drawn by
// tab.js, rasterized), a fretboard with where to press now and next, the judge's word, and big buttons.
const PANEL = { w: 1600, h: 1100, worldW: 1.1 }; // canvas pixels; width on the plane in meters
const PC = { bg: "rgba(17,22,24,0.9)", surface: "#1a2124", fg: "#e3e9ea", muted: "#8e9ca0", line: "#2a3337",
  accent: "#1a98ff", accentSoft: "#10304a", good: "#5cc48a", warn: "#e0b04a", bad: "#e57373", wood: "#2b2420" };
const PFONT = '"Zen Kaku Gothic New", "Hiragino Sans", "Noto Sans JP", system-ui, sans-serif';
const PMONO = '"IBM Plex Mono", ui-monospace, Menlo, monospace';
// areas (canvas pixels)
const PA = { head: [0, 92], meter: [92, 100], feed: [104, 172], tab: [178, 690], fret: [700, 940], btns: [962, 1078] };

const panel = (() => {
  const canvas = document.createElement("canvas");
  canvas.width = PANEL.w; canvas.height = PANEL.h;
  const g = canvas.getContext("2d");
  const st = { version: 0, dirty: true, hover: null, pressed: null, buttons: [], tabRows: [], meterInCanvas: true, onDraw: null };

  /* ----- icons (Lucide, from icons.js) as images, one per color ----- */
  const iconImgs = new Map();
  function icon(name, color) {
    const key = name + color;
    if (!iconImgs.has(key)) {
      const img = new Image();
      const filled = FILLED_ICONS.has(name);
      img.onload = () => invalidate();
      img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(
        `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96" viewBox="0 0 24 24" fill="${filled ? color : "none"}" stroke="${color}" stroke-width="${filled ? 1.5 : 2}" stroke-linecap="round" stroke-linejoin="round">${ICONS[name] || ""}</svg>`);
      iconImgs.set(key, img);
    }
    const img = iconImgs.get(key);
    return img.complete && img.naturalWidth ? img : null;
  }

  /* ----- the TAB rows, rasterized from tab.js's SVG ----- */
  // style properties the CSS gives the TAB; copied onto each element so the SVG draws the same as an image
  const STYLE_PROPS = ["fill", "fill-opacity", "stroke", "stroke-width", "stroke-opacity", "stroke-dasharray", "stroke-linecap",
    "stroke-linejoin", "opacity", "font-family", "font-size", "font-weight", "font-style", "text-anchor", "dominant-baseline", "display", "visibility"];
  const rowCache = new WeakMap(); // svg -> { sig, img, loading }
  function rowSig(svg) {
    let sig = "";
    svg.querySelectorAll(".tab-step[data-state], .tab-step[data-playing]").forEach(e => { sig += e.dataset.i + (e.dataset.state || "") + (e.hasAttribute("data-playing") ? "p" : "") + ","; });
    return sig;
  }
  function rasterize(svg) {
    const sig = rowSig(svg);
    let c = rowCache.get(svg);
    if (c && c.sig === sig) return c.img;
    if (c && c.loading === sig) return c.img; // the newer picture is on its way; keep showing the last one
    const clone = svg.cloneNode(true), src = svg.querySelectorAll("*"), dst = clone.querySelectorAll("*");
    src.forEach((e, k) => {
      const cs = getComputedStyle(e);
      dst[k].setAttribute("style", STYLE_PROPS.map(p => `${p}:${cs.getPropertyValue(p)}`).join(";"));
    });
    const vb = svg.viewBox.baseVal;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    clone.setAttribute("width", vb.width * 2); clone.setAttribute("height", vb.height * 2);
    const img = new Image();
    c = c || { sig: null, img: null };
    c.loading = sig;
    rowCache.set(svg, c);
    img.onload = () => { if (c.loading === sig) { c.img = img; c.sig = sig; c.loading = null; invalidate(); } };
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(new XMLSerializer().serializeToString(clone));
    return c.img;
  }

  /* ----- drawing ----- */
  function roundRect(x, y, w, h, r) { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); }
  function text(s, x, y, size, color, opts = {}) {
    g.font = `${opts.weight || 500} ${size}px ${opts.mono ? PMONO : PFONT}`;
    g.fillStyle = color; g.textAlign = opts.align || "left"; g.textBaseline = "middle";
    if (opts.max) {
      // shorten to fit
      let t = s;
      while (t.length > 1 && g.measureText(t).width > opts.max) t = t.slice(0, -1);
      if (t !== s) t = t.slice(0, -1) + "…";
      s = t;
    }
    g.fillText(s, x, y);
  }

  function drawHead(v) {
    const [y0, y1] = PA.head, cy = (y0 + y1) / 2;
    const grip = icon("grip-horizontal", PC.muted);
    if (grip) g.drawImage(grip, 22, cy - 24, 48, 48);
    text(v.title, 86, cy, 40, PC.fg, { weight: 700, max: 1060 });
    text(v.progress, PANEL.w - 32, cy, 38, PC.muted, { align: "right", mono: true });
    g.fillStyle = PC.line; g.fillRect(0, y1 - 1, PANEL.w, 1);
  }

  function drawMeter(level) {
    const [y0, y1] = PA.meter;
    g.fillStyle = PC.line; g.fillRect(24, y0, PANEL.w - 48, y1 - y0);
    g.fillStyle = PC.good; g.fillRect(24, y0, (PANEL.w - 48) * level, y1 - y0);
  }

  function drawFeedback(v) {
    const [y0, y1] = PA.feed, cy = (y0 + y1) / 2;
    const color = v.kind === "ok" ? PC.good : v.kind === "ng" ? PC.bad : PC.muted;
    let x = 32;
    if (v.feedback) { text(v.feedback, x, cy, 36, color, { weight: 700, max: PANEL.w - 64 }); g.font = `700 36px ${PFONT}`; x += Math.min(PANEL.w - 64, g.measureText(v.feedback).width) + 28; }
    if (v.where && x < PANEL.w - 200) text(v.where, x, cy, 30, PC.warn, { max: PANEL.w - 32 - x });
  }

  // the row with the step being played or practiced, and the one after it
  function drawTab(v) {
    const [y0, y1] = PA.tab;
    st.tabRows = [];
    if (!v.tabHost) return;
    const rows = [...v.tabHost.querySelectorAll("svg.tab")];
    if (!rows.length) return;
    const mark = v.tabHost.querySelector(".tab-step[data-playing]") || v.tabHost.querySelector('.tab-step[data-state="current"]');
    let r = mark ? rows.indexOf(mark.ownerSVGElement) : 0;
    if (r < 0) r = 0;
    // the current row big (read while playing), the next one smaller under it
    const show = rows.slice(r, r + 2), slots = [(y1 - y0) * 0.63, (y1 - y0) * 0.37];
    let y = y0;
    show.forEach((svg, k) => {
      const vb = svg.viewBox.baseVal, scale = Math.min((PANEL.w - 48) / vb.width, slots[k] / vb.height);
      const x = 24, top = y + (slots[k] - vb.height * scale) / 2;
      const img = rasterize(svg);
      if (img) { g.globalAlpha = k ? 0.75 : 1; g.drawImage(img, x, top, vb.width * scale, vb.height * scale); g.globalAlpha = 1; }
      st.tabRows.push({ svg, x, y: top, scale, h: vb.height * scale });
      y += slots[k];
    });
    if (show.length === 2) { g.fillStyle = PC.line; g.fillRect(24, y0 + slots[0], PANEL.w - 48, 1); }
  }

  // the neck as the player sees it looking down: headstock left, 6th string on top
  function drawFretboard(v) {
    const [y0, y1] = PA.fret;
    const cur = v.step, next = v.nextStep;
    // name of what is played now
    const name = !cur ? "" : cur.brush ? "×" : cur.chord || (cur.notes.length ? stepMidis(cur).map(m => NOTE_NAMES[((m % 12) + 12) % 12]).join(" ") : "");
    text(name, 120, (y0 + y1) / 2 - 8, name.length > 4 ? 40 : 64, PC.accent, { weight: 700, align: "center", max: 210 });
    if (cur && cur.capo) text(`Capo ${cur.capo}`, 120, y1 - 26, 26, PC.muted, { align: "center" });

    const frets = [...(cur ? cur.notes : []), ...(next ? next.notes : [])].map(n => n[1]);
    const maxF = Math.max(0, ...frets);
    const SLOTS = 15, lo = maxF <= SLOTS ? 1 : maxF - SLOTS + 3; // first fret shown
    const nx = 300, right = PANEL.w - 30, fw = (right - nx) / SLOTS;
    const top = y0 + 26, gap = (y1 - y0 - 72) / 5;
    const sy = s => top + (6 - s) * gap; // string s (1..6) -> y (6th string on top)
    const fx = f => (f === 0 ? nx - 34 : nx + (f - lo + 0.5) * fw); // center of fret f's space
    // wood
    g.fillStyle = PC.wood; g.fillRect(nx, top - 14, right - nx, gap * 5 + 28);
    // inlays
    g.fillStyle = "rgba(227,233,234,0.16)";
    for (let f = lo; f < lo + SLOTS; f++) {
      const m = f % 12;
      if ([3, 5, 7, 9].includes(m)) { g.beginPath(); g.arc(fx(f), top + gap * 2.5, 10, 0, 7); g.fill(); }
      if (m === 0 && f > 0) { for (const k of [1.5, 3.5]) { g.beginPath(); g.arc(fx(f), top + gap * k, 10, 0, 7); g.fill(); } }
    }
    // frets and nut
    for (let k = 0; k <= SLOTS; k++) {
      const x = nx + k * fw;
      g.fillStyle = k === 0 && lo === 1 ? "#d9d4c7" : "rgba(200,200,200,0.55)";
      g.fillRect(x - (k === 0 && lo === 1 ? 4 : 1.5), top - 14, k === 0 && lo === 1 ? 8 : 3, gap * 5 + 28);
    }
    // fret numbers under the neck at the inlays (and the first fret shown when not at the nut)
    for (let f = lo; f < lo + SLOTS; f++) {
      if ([3, 5, 7, 9, 0].includes(f % 12) || (f === lo && lo > 1)) text(String(f), fx(f), y1 - 16, 24, PC.muted, { align: "center", mono: true });
    }
    // strings (thicker toward the 6th)
    for (let s = 1; s <= 6; s++) {
      g.fillStyle = "rgba(220,220,215,0.8)";
      const t = 1 + (s - 1) * 0.5;
      g.fillRect(nx - 60, sy(s) - t / 2, right - nx + 60, t);
      text(STRING_LABELS[s - 1], nx - 82, sy(s), 24, PC.muted, { align: "center", mono: true });
    }
    const dot = (n, filled) => {
      const s = n[0], f = n[1], x = fx(f), y = sy(s), r = Math.min(gap * 0.46, 22);
      g.beginPath(); g.arc(x, y, r, 0, 7);
      if (filled) { g.fillStyle = PC.accent; g.fill(); text(String(f), x, y + 1, 24, "#fff", { weight: 700, align: "center", mono: true }); }
      else { g.lineWidth = 4; g.strokeStyle = "rgba(142,156,160,0.9)"; g.stroke(); }
    };
    // what comes next: hollow rings; what to play now: filled with its fret number
    if (next && !next.brush) next.notes.filter(n => n[1] >= lo || n[1] === 0).forEach(n => dot(n, false));
    if (cur && !cur.brush) {
      cur.notes.filter(n => n[1] >= lo || n[1] === 0).forEach(n => dot(n, true));
      // muted strings, and the strings a chord leaves out
      const muted = new Set(cur.mute || []);
      if (cur.chord) for (let s = 1; s <= 6; s++) if (!cur.notes.some(n => n[0] === s)) muted.add(s);
      for (const s of muted) text("×", nx - 34, sy(s), 34, PC.bad, { weight: 700, align: "center" });
    }
  }

  function drawButtons(v) {
    const [y0, y1] = PA.btns, list = v.buttons;
    // the row's natural width; narrower buttons and gaps when that is wider than the panel
    const natural = list.reduce((a, b) => a + (b.w || (y1 - y0)) + 18, -18);
    const k = Math.min(1, (PANEL.w - 48) / natural);
    const size = (y1 - y0) * k, gapX = 18 * k, top = y0 + (y1 - y0 - size) / 2;
    const total = natural * k;
    let x = (PANEL.w - total) / 2;
    st.buttons = [];
    for (const b of list) {
      const w = (b.w || (y1 - y0)) * k;
      if (b.label && !b.id) { // a value shown between buttons
        text(b.label, x + w / 2, top + size / 2, 34 * k, PC.fg, { align: "center", mono: true });
        x += w + gapX; continue;
      }
      const hover = st.hover === b.id, pressed = st.pressed === b.id;
      roundRect(x, top, w, size, 22 * k);
      g.fillStyle = b.on ? PC.accent : pressed ? PC.accentSoft : hover ? "#24303a" : PC.surface; g.fill();
      g.lineWidth = 3; g.strokeStyle = b.on || hover ? PC.accent : PC.line; g.stroke();
      const color = b.on ? "#fff" : b.color || PC.fg;
      const img = icon(b.icon, color);
      const iw = (b.badge ? 52 : 60) * k;
      if (img) g.drawImage(img, x + w / 2 - iw / 2 - (b.badge ? 12 * k : 0), top + size / 2 - iw / 2, iw, iw);
      if (b.badge) text(b.badge, x + w / 2 + 26 * k, top + size / 2 + 18 * k, 30 * k, color, { weight: 700, align: "center", mono: true });
      st.buttons.push({ id: b.id, x, y: top, w, h: size });
      x += w + gapX;
    }
  }

  function draw() {
    const v = st.view;
    if (!v) return;
    st.dirty = false;
    g.clearRect(0, 0, PANEL.w, PANEL.h);
    roundRect(0, 0, PANEL.w, PANEL.h, 28); g.fillStyle = PC.bg; g.fill();
    drawHead(v);
    if (st.meterInCanvas) drawMeter(v.level || 0);
    drawFeedback(v);
    drawTab(v);
    drawFretboard(v);
    drawButtons(v);
    st.version++;
    if (st.onDraw) st.onDraw();
  }

  // redraw soon (the page's next frame, or the MR frame loop when that runs)
  let raf = 0;
  function invalidate() {
    st.dirty = true;
    if (!raf && !st.external) raf = requestAnimationFrame(() => { raf = 0; if (st.dirty) draw(); });
  }

  // what is at canvas point (x, y): { type: "grip" } | { type: "button", id } | { type: "step", i } | null
  function hit(x, y) {
    if (x < 0 || y < 0 || x > PANEL.w || y > PANEL.h) return null;
    if (y < PA.head[1]) return { type: "grip" };
    for (const b of st.buttons) if (x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h) return { type: "button", id: b.id };
    for (const r of st.tabRows) {
      if (y < r.y || y > r.y + r.h) continue;
      const ux = (x - r.x) / r.scale;
      for (const hl of r.svg.querySelectorAll(".tab-step > .tab-hl")) {
        const hx = +hl.getAttribute("x"), hw = +hl.getAttribute("width");
        if (ux >= hx && ux <= hx + hw) return { type: "step", i: +hl.parentNode.dataset.i };
      }
    }
    return { type: "panel" };
  }

  return {
    canvas, hit, draw, invalidate,
    get buttons() { return st.buttons; },
    get version() { return st.version; },
    get dirty() { return st.dirty; },
    set view(v) { st.view = v; invalidate(); },
    get view() { return st.view; },
    set hover(id) { if (st.hover !== id) { st.hover = id; invalidate(); } },
    set pressed(id) { if (st.pressed !== id) { st.pressed = id; invalidate(); } },
    // in MR the frame loop draws, and the level meter is drawn there (not worth a texture upload per frame)
    set external(on) { st.external = on; st.meterInCanvas = !on; invalidate(); },
    set onDraw(fn) { st.onDraw = fn; }
  };
})();
