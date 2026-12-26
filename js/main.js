/* ===== Guitaric MR: song list, practice (wait mode), audio ===== */
// Songs are the same as Guitaric's (localStorage "guitaric.songs" on the same site, and the same
// .guitaric.json files). The judging is Guitaric's own (judge.js); this file shows it on the panel.
const $ = id => document.getElementById(id);
const FFT_SIZE = 16384;
let ctx = null, analyser = null;

function setAudioSession(recording) {
  try { if (navigator.audioSession) navigator.audioSession.type = recording ? "play-and-record" : "playback"; } catch (e) {}
}
function ensureContext() {
  if (!ctx) {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    analyser = ctx.createAnalyser();
    analyser.fftSize = FFT_SIZE;
    analyser.smoothingTimeConstant = 0;
  }
  if (ctx.state !== "running") ctx.resume().catch(() => {});
  return ctx;
}
["pointerup", "keydown"].forEach(type => document.addEventListener(type, () => {
  if (ctx && ctx.state !== "running") ctx.resume().catch(() => {});
}, { passive: true }));

/* ----- practice state (the fields judge.js and metronome.js use) ----- */
const practice = {
  song: null, view: null, idx: 0, tab: null, stream: null, source: null, timer: 0,
  tracker: createTracker(), okRun: 0, missRun: 0, fresh: true, silent: 0, wrongShown: false, sameAsPrev: false, loose: false, lastOk: false, ringing: [], strummed: false,
  onsetDet: null, tap: null, tapOut: null, onsets: [], lastStrum: -1,
  marks: [], startedAt: 0, mutedUntil: 0, wakeLock: null,
  feedback: "", kind: "", where: "", level: 0, loop: false, loopCount: 0, barStart: [], at: [], lastTick: 0
};
const model = { sources: [], timers: [], gain: null, from: null, cur: 0 };
let currentView = "songs";
const practiceShown = () => currentView === "practice";

const practiceLevel = db => {
  const lv = Math.max(0, Math.min(1, (db + 70) / 60));
  practice.level = lv;
  if (panel.view) { panel.view.level = lv; if (!xrActive()) panel.invalidate(); }
};

/* ----- what the panel shows ----- */
function panelView() {
  const steps = practice.song ? practice.song.steps : [];
  const i = Math.min(practice.idx, steps.length - 1);
  const cur = steps[playing() ? model.cur : i];
  const k = playing() ? model.cur : i;
  let next = null;
  for (let j = k + 1; j < steps.length; j++) if (steps[j].notes.length || steps[j].brush) { next = steps[j]; break; }
  const done = practice.idx >= steps.length;
  const rate = transport.rate;
  return {
    title: practice.title || "",
    progress: steps.length ? `${Math.min(practice.idx + 1, steps.length)} / ${steps.length}` : "",
    feedback: neck.cal ? neckCalLabel() : practice.feedback, kind: neck.cal ? "" : practice.kind, where: neck.cal ? "" : practice.where, level: practice.level,
    tabHost: $("tabHost"),
    step: done ? null : cur, nextStep: done ? null : next,
    buttons: [
      { id: "restart", icon: "skip-back" },
      { id: "prev", icon: "chevron-left" },
      { id: "next", icon: "chevron-right" },
      { id: "model", icon: playing() ? "square" : "play", on: playing() },
      { id: "loop", icon: "repeat", on: practice.loop },
      { id: "click", icon: "drum", badge: transport.click ? String(transport.click) : "", on: !!transport.click, w: 150 },
      { id: "slower", icon: "minus" },
      { label: `×${rate.toFixed(Math.round(rate * 100) % 10 ? 2 : 1)}`, w: 130 },
      { id: "faster", icon: "plus" },
      { id: "mic", icon: "mic", on: !!practice.stream, color: PC.accent },
      ...(xrActive() ? [{ id: "calibrate", icon: "guitar", on: !!neck.cal }, { id: "recenter", icon: "locate-fixed" }, { id: "exit", icon: "log-out" }] : [])
    ]
  };
}
const playing = () => model.sources.length > 0;
function refresh() { panel.view = panelView(); }

/* ----- practice (as in Guitaric's practice.js) ----- */
function loadPracticeSong(s) {
  if (playing()) stopModel();
  practice.title = s.title || "無題の曲";
  practice.songId = s.id;
  practice.view = buildSong(s);
  practice.song = expandSong(practice.view);
  practice.at = practice.view.steps.map(() => []);
  practice.song.steps.forEach((st, k) => practice.at[st.src].push(k));
  // the first step of each step's bar (in playing order), for looping a bar
  const barCells = practice.song.timeSig[0] * practice.song.grid / 4;
  let cells = 0, head = 0;
  practice.barStart = practice.song.steps.map((st, k) => { if (cells % barCells === 0) head = k; cells += st.len; return head; });
  // laid out about 960 units wide, so the current row fills the panel's TAB area at a readable size
  $("tabHost").style.width = Math.round(1010 * TAB.scale) + "px";
  practice.tab = renderTab($("tabHost"), practice.view, {});
  setMetroSong(practice.song);
  restartPractice();
}

function nearestPlace(i) {
  const places = practice.at[i] || [i];
  return places.reduce((a, k) => (Math.abs(k - practice.idx) <= Math.abs(a - practice.idx) ? k : a));
}
function showStep(i) { if (practice.at[i]) practice.tab.setState(i, practice.marks[nearestPlace(i)] || ""); }
function markStep(k, state) { practice.marks[k] = state; showStep(practice.song.steps[k].src); }

function restartPractice() {
  practice.startedAt = 0; practice.loopCount = 0;
  practice.tab.clearStates(); practice.marks = [];
  gotoStep(0);
}

function gotoStep(i) {
  const steps = practice.song.steps;
  for (let k = 0; k < steps.length; k++) if (k >= i || practice.marks[k] === "current") practice.marks[k] = "";
  practice.idx = i;
  practice.view.steps.forEach((_, s) => showStep(s));
  practice.okRun = 0; practice.missRun = 0; practice.fresh = false;
  if (i >= steps.length) { finishPractice(); return; }
  const prev = steps.slice(0, i).reverse().find(x => x.notes.length);
  practice.sameAsPrev = !!prev && soundKey(prev) === soundKey(steps[i]);
  const next = steps.slice(i + 1).find(x => x.notes.length);
  practice.loose = !!steps[i].loose || !!steps[i].pm || (!!steps[i].chord && practice.sameAsPrev && !!next && soundKey(next) !== soundKey(steps[i]));
  practice.ringing = prev ? stepMidis(prev).map(m => m % 12) : [];
  practice.last = null;
  practice.strummed = false;
  markStep(i, "current");
  const st = steps[i];
  practice.where = practice.loose ? (st.loose || st.pm ? "判定ゆるめ" : "コードチェンジ前（判定ゆるめ）") : "";
  if (practice.loop && practice.loopCount) practice.where = [practice.where, `ループ ${practice.loopCount + 1}回目`].filter(Boolean).join("　");
  setFeedback("", "");
}

function setFeedback(msg, kind) { practice.feedback = msg; practice.kind = kind; refresh(); }

function finishPractice() {
  const secs = practice.startedAt ? (performance.now() - practice.startedAt) / 1000 : 0;
  practice.where = `かかった時間 ${secs.toFixed(1)} 秒`;
  setFeedback("最後まで弾けました", "ok");
}

function showWrong(st, res, tr, j) {
  practice.wrongShown = true;
  if (!practice.startedAt) practice.startedAt = performance.now();
  const heard = st.chord && tr.cands && tr.cands[0] ? tr.cands[0].name.replace("（単音）", "")
    : res.notes.slice().sort((a, b) => b.salience - a.salience).slice(0, st.notes.length > 1 ? 3 : 1).map(n => noteName(n.midi)).join(" ");
  const why = [j.missing.length ? `${j.missing.join("・")} が聞こえません` : "", j.extra.length ? `余計な音 ${j.extra.join("・")}` : ""].filter(Boolean).join("、");
  setFeedback(`今鳴っているのは ${heard || "—"}` + (why ? `（${why}）` : ""), "ng");
}

function passStep() {
  if (!practice.startedAt) practice.startedAt = performance.now();
  const k = practice.idx;
  markStep(k, "done");
  practice.lastOk = false;
  const next = playableIndex(k + 1);
  // looping a bar: past its last note, back to its first
  if (practice.loop && (next >= practice.song.steps.length || practice.barStart[next] !== practice.barStart[k])) {
    practice.loopCount++;
    gotoStep(playableIndex(practice.barStart[k]));
  } else gotoStep(next);
  if (practice.idx < practice.song.steps.length) setFeedback("OK", "ok");
}

function stepTap(i) {
  if (playing()) stopModel();
  practice.loopCount = 0;
  gotoStep(nearestPlace(i));
}

/* ----- mic ----- */
async function startMic() {
  setAudioSession(true);
  ensureContext();
  try {
    practice.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) {
    setFeedback("マイクを使えませんでした（" + (e.name || "error") + "）", "ng");
    return false;
  }
  practice.source = ctx.createMediaStreamSource(practice.stream);
  practice.source.connect(analyser);
  practice.tracker.reset();
  practice.onsetDet = createOnsetDetector(ctx.sampleRate);
  practice.onsets = []; practice.lastStrum = -1;
  practice.tap = ctx.createScriptProcessor(1024, 1, 1);
  practice.tap.onaudioprocess = e => {
    const x = e.inputBuffer.getChannelData(0);
    practice.onsets.push(...practice.onsetDet.push(x, ctx.currentTime - x.length / ctx.sampleRate));
  };
  practice.tapOut = ctx.createGain(); practice.tapOut.gain.value = 0;
  practice.source.connect(practice.tap); practice.tap.connect(practice.tapOut); practice.tapOut.connect(ctx.destination);
  setFeedback("", "");
  showMicButton();
  updateMetronome();
  try { practice.wakeLock = await navigator.wakeLock.request("screen"); } catch (e) {}
  // judged ~14 times a second; the MR frame loop also calls judgeTick (page timers may slow down there)
  practice.timer = setInterval(judgeTick, 35);
  return true;
}

const judgeBuf = new Float32Array(FFT_SIZE);
function judgeTick() {
  if (!practice.stream) return;
  const now = performance.now();
  if (now - practice.lastTick < 70) return;
  practice.lastTick = now;
  analyser.getFloatTimeDomainData(judgeBuf);
  practiceTick(judgeBuf);
}

function stopMic() {
  setAudioSession(false);
  clearInterval(practice.timer); practice.timer = 0;
  if (practice.stream) practice.stream.getTracks().forEach(t => t.stop());
  [practice.source, practice.tap, practice.tapOut].forEach(n => n && n.disconnect());
  if (practice.tap) practice.tap.onaudioprocess = null;
  practice.stream = practice.source = practice.tap = practice.tapOut = null;
  if (practice.wakeLock) { practice.wakeLock.release().catch(() => {}); practice.wakeLock = null; }
  practice.level = 0;
  showMicButton();
  updateMetronome();
  refresh();
}

function showMicButton() {
  const b = $("pMic"), on = !!practice.stream;
  b.setAttribute("aria-pressed", String(on));
  b.title = on ? "マイクを停止" : "マイクを開始";
  b.setAttribute("aria-label", b.title);
}

/* ----- model playback (player.js) ----- */
function stopModel(natural) {
  const was = playing();
  if (!natural) model.sources.forEach(src => { try { src.stop(); } catch (e) {} });
  model.timers.forEach(clearTimeout);
  if (model.gain) { const gn = model.gain; if (natural) setTimeout(() => gn.disconnect(), 2500); else gn.disconnect(); }
  model.sources = []; model.timers = []; model.gain = null;
  if (practice.tab) practice.tab.setPlaying(-1);
  if (was && model.from != null && practice.song) {
    const to = transport.stopMode === "return" ? model.from : model.cur;
    if (to !== practice.idx && to < practice.song.steps.length) gotoStep(to);
  }
  practice.mutedUntil = natural ? practice.mutedUntil : Math.min(practice.mutedUntil, ctx ? ctx.currentTime : 0);
  practice.tracker.reset();
  updateMetronome();
  refresh();
}

function playModel() {
  ensureContext();
  if (playing()) { stopModel(); return; }
  const from = Math.min(practice.idx, practice.song.steps.length - 1), rate = transport.rate;
  stopMetronome();
  const gain = ctx.createGain(); gain.gain.value = transportGain(); gain.connect(ctx.destination);
  const r = scheduleSong(practice.song, from, rate, gain, i => {
    model.cur = i; practice.tab.setPlaying(practice.song.steps[i].src); refresh();
  });
  scheduleSongClicks(practice.song, from, rate, r.start, gain);
  model.sources = r.sources; model.timers = r.timers; model.gain = gain; model.from = from; model.cur = from;
  model.timers.push(whenHeard([{ t: r.end, fn: () => stopModel(true) }]));
  practice.mutedUntil = r.end + 1.8;
  practice.tracker.reset();
  refresh();
}

transport.listeners.push(key => {
  if (key === "vol" && model.gain) model.gain.gain.value = transportGain();
  if ((key === "rate" || key === "click") && playing()) {
    const from = model.from, cur = model.cur;
    model.from = null; stopModel(); gotoStep(cur); playModel(); model.from = from;
  }
  refresh();
});

/* ----- the panel's buttons (page clicks and MR rays alike) ----- */
const RATES = [0.25, 0.4, 0.5, 0.6, 0.7, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5];
function panelPress(h) {
  if (!h) return;
  ensureContext();
  if (h.type === "step") { stepTap(h.i); return; }
  if (h.type !== "button") return;
  const steps = practice.song.steps;
  switch (h.id) {
    case "restart": if (playing()) { model.from = null; stopModel(); } restartPractice(); break;
    case "prev": if (practice.idx > 0) { practice.loopCount = 0; gotoStep(Math.min(practice.idx, steps.length) - 1); } break;
    case "next":
      if (practice.idx >= steps.length) break;
      if (judged(steps[practice.idx])) markStep(practice.idx, "skipped");
      practice.loopCount = 0; gotoStep(practice.idx + 1); break;
    case "model": playModel(); break;
    case "loop": practice.loop = !practice.loop; practice.loopCount = 0; refresh(); break;
    case "click": setTransport("click", transport.click === 0 ? 4 : transport.click === 4 ? 8 : 0); break;
    case "slower": case "faster": {
      const k = RATES.findIndex(r => r >= transport.rate - 1e-6);
      const at = k < 0 ? RATES.length - 1 : k;
      setTransport("rate", RATES[Math.max(0, Math.min(RATES.length - 1, at + (h.id === "faster" ? 1 : -1)))]);
      break;
    }
    case "mic": practice.stream ? stopMic() : startMic(); break;
    case "calibrate": neckStartCal(); break;
    case "recenter": xrRecenter(); break;
    case "exit": xrExit(); break;
  }
}

// mouse / touch on the page's copy of the panel
{
  const cv = panel.canvas;
  cv.id = "panel"; cv.className = "xr-panel";
  const at = e => { const r = cv.getBoundingClientRect(); return panel.hit((e.clientX - r.left) / r.width * PANEL.w, (e.clientY - r.top) / r.height * PANEL.h); };
  cv.addEventListener("pointermove", e => { const h = at(e); panel.hover = h && h.type === "button" ? h.id : null; cv.style.cursor = h && (h.type === "button" || h.type === "step") ? "pointer" : ""; });
  cv.addEventListener("pointerleave", () => { panel.hover = null; });
  cv.addEventListener("click", e => panelPress(at(e)));
}

/* ----- song list ----- */
function dateText(t) {
  if (!t) return "";
  const d = new Date(t), now = new Date(), pad = n => String(n).padStart(2, "0");
  return d.getFullYear() === now.getFullYear() ? `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}` : `${d.getFullYear()}/${d.getMonth() + 1}/${d.getDate()}`;
}
function renderSongList() {
  const ul = $("songList");
  ul.textContent = "";
  for (const s of allSongs()) {
    const li = document.createElement("li");
    const open = document.createElement("button");
    open.type = "button"; open.className = "song-open";
    const t = document.createElement("span"); t.className = "song-title"; t.textContent = s.title || "無題の曲";
    const d = document.createElement("span"); d.className = "song-date"; d.textContent = s.preset ? "プリセット" : dateText(s.updated);
    open.append(t, d);
    open.addEventListener("click", () => { location.hash = "practice/" + encodeURIComponent(s.id); });
    const more = document.createElement("button");
    more.type = "button"; more.className = "icon"; more.title = "その他"; more.setAttribute("aria-label", "その他");
    more.innerHTML = iconSvg("ellipsis");
    more.addEventListener("click", () => showMenu(more, [
      { label: "共有", icon: "share-2", run: () => openShare([s], s.title || "無題の曲") },
      { label: "書き出す", icon: "download", run: () => exportSongs([s], s.title || "guitaric") }
    ]));
    li.append(open, more);
    ul.append(li);
  }
}

$("sMenu").addEventListener("click", e => showMenu(e.currentTarget, [
  { label: "自分の曲をすべて共有", icon: "share-2", run: () => {
    const mine = loadUserSongs();
    if (!mine.length) { $("sMsg").textContent = "共有する自分の曲がありません"; return; }
    openShare(mine, `自分の曲（${mine.length}曲）`);
  } },
  { label: "QRコードを読み取る", icon: "scan-qr-code", run: openScanner },
  { label: "共有リンクから読み込む", icon: "clipboard-paste", run: pasteLink },
  { label: "自分の曲をすべて書き出す", icon: "download", run: () => {
    const mine = loadUserSongs();
    if (!mine.length) { $("sMsg").textContent = "書き出す自分の曲がありません"; return; }
    exportSongs(mine, `guitaric-songs-${dateStamp()}`);
    $("sMsg").textContent = `${mine.length}曲を書き出しました`;
  } },
  { label: "ファイルから読み込む", icon: "upload", file: true, multiple: true, accept: ".json,.txt,application/json,text/plain", run: async files => {
    if (!files.length) return;
    const r = await addSongFiles([...files]);
    if (r.added.length) renderSongList();
    $("sMsg").textContent = importMessage(r);
  } },
]));
$("sEdit").addEventListener("click", () => { location.href = "https://aukdata.github.io/guitaric/#songs"; });

/* ----- screens ----- */
function showView() {
  const [name, id] = location.hash.slice(1).split("/");
  const song = name === "practice" && allSongs().find(s => s.id === decodeURIComponent(id || ""));
  currentView = song ? "practice" : "songs";
  $("view-songs").hidden = currentView !== "songs";
  $("view-practice").hidden = currentView !== "practice";
  if (currentView === "songs") {
    if (playing()) stopModel();
    if (practice.stream) stopMic();
    renderSongList();
    return;
  }
  if (!practice.song || practice.songId !== song.id) loadPracticeSong(song);
  updateMetronome();
  refresh();
}
window.addEventListener("hashchange", () => route());
// another tab (Guitaric) saved a song: show it
window.addEventListener("storage", e => { if (e.key === SONG_KEY && currentView === "songs") renderSongList(); });

$("pBack").addEventListener("click", () => { location.hash = ""; });
$("pMic").addEventListener("click", () => (practice.stream ? stopMic() : startMic()));
document.addEventListener("keydown", e => {
  if (currentView !== "practice" || e.target.closest("input, textarea, select")) return;
  const id = { ArrowRight: "next", ArrowLeft: "prev", " ": "model", Home: "restart", l: "loop" }[e.key];
  if (id) { e.preventDefault(); panelPress({ type: "button", id }); }
});

$("pMR").addEventListener("click", enterMR);
xrCheckSupport();

$("panelSlot").append(panel.canvas);
// a share link (#s=…) or one of several QR codes (#q=…) opened here (share.js), else the screen in the hash
async function route() {
  if (/^#[sq]=/.test(location.hash) && (await takeHash())) return;
  showView();
}
// (after share.js has loaded)
document.addEventListener("DOMContentLoaded", route);


// service worker only works over http(s); opening the file directly still works without it
if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
  navigator.serviceWorker.register("sw.js").catch(() => {});
}
