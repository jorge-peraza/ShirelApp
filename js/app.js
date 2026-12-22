import { PaintSim } from './sim.js';
import { PaintRenderer, SwatchMaker, BrushStroke } from './renderer.js';
import { PAINTS, paintById, PRESETS, solveRecipe } from './paints.js';
import { randomTarget } from './tonos.js';
import * as C from './color.js';

const $ = s => document.querySelector(s);
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
const wait = ms => new Promise(r => setTimeout(r, ms));

const state = { target: null, counts: {}, undo: [], busy: false, mode: 'random', anim: null, amount: 1 };

// ---------- Vibración ligera (iPhone: truco del interruptor nativo, iOS 18+) ----------
const haptic = (() => {
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'checkbox'; input.setAttribute('switch', '');
  label.appendChild(input);
  label.style.cssText = 'position:fixed;left:-200px;top:0;opacity:0;pointer-events:none';
  document.body.appendChild(label);
  return () => { try { if (navigator.vibrate) navigator.vibrate(10); else label.click(); } catch (_) {} };
})();

// ---------- Motor ----------
const canvas = $('#paint');
const inner = $('#boardInner');
let renderer, swatches, sim;
try {
  renderer = new PaintRenderer(canvas);
  renderer.bg = [0.933, 0.918, 0.882]; // blanco hueso de lienzo imprimado (#EEEAE1)
  renderer.canvasTex = 1;
  swatches = new SwatchMaker();
} catch (err) {
  console.error(err);
  $('#nogl').hidden = false;
}

function layout() {
  if (!renderer) return;
  const r = inner.getBoundingClientRect();
  if (r.width < 10 || r.height < 10) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  renderer.resizeCanvas(r.width, r.height, dpr);
  const scale = Math.min(0.65, 300 / Math.max(r.width, r.height));
  renderer.k = scale / 0.65; renderer.bump = 14.6 * scale; // relieve y sombras iguales a cualquier resolución
  const W = Math.max(40, Math.round(r.width * scale)), H = Math.max(40, Math.round(r.height * scale));
  if (!sim) sim = new PaintSim(W, H);
  else if (W !== sim.W || H !== sim.H) sim.resizeTo(W, H);
  if (renderer.W !== W || renderer.H !== H) renderer.setSimSize(W, H);
  sim.markAll();
  requestRender();
}

let rafPending = false;
function requestRender() {
  if (rafPending || !renderer) return;
  rafPending = true;
  requestAnimationFrame(frame);
}
function frame(now) {
  rafPending = false;
  if (state.anim) {
    if (state.anim(now)) state.anim = null;
  } else {
    if (sim.settleLeft > 0 && !stroke) { sim.settle(); sim.settle(); } // la gota se asienta por su peso
    flushToScreen();
  }
  renderer.draw();
  if (state.anim || sim.settleLeft > 0) requestRender();
}

function flushToScreen() {
  const rows = sim.flush();
  if (rows) renderer.upload(sim.tex, rows[0], rows[1]);
}

function toCell(e) {
  const r = canvas.getBoundingClientRect();
  return [(e.clientX - r.left) * sim.W / r.width, (e.clientY - r.top) * sim.H / r.height];
}

// ---------- Deshacer ----------
function pushUndo() {
  state.undo.push({ snap: sim.snapshot(), counts: { ...state.counts } });
  if (state.undo.length > 15) state.undo.shift();
  $('#btnUndo').disabled = false;
}
function undo() {
  if (state.busy || !state.undo.length) return;
  const u = state.undo.pop();
  sim.restore(u.snap);
  state.counts = u.counts;
  $('#btnUndo').disabled = !state.undo.length;
  haptic();
  afterChange();
  requestRender();
}

// ---------- Mezclar con el dedo ----------
let stroke = null;
canvas.addEventListener('pointerdown', e => {
  if (!sim || state.busy || stroke) return;
  const [x, y] = toCell(e);
  canvas.setPointerCapture(e.pointerId);
  pushUndo();
  sim.beginStroke(x, y);
  stroke = { id: e.pointerId, moved: 0, lx: x, ly: y };
});
canvas.addEventListener('pointermove', e => {
  if (!stroke || e.pointerId !== stroke.id) return;
  const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
  for (const ev of (evs.length ? evs : [e])) {
    const [x, y] = toCell(ev);
    stroke.moved += Math.hypot(x - stroke.lx, y - stroke.ly);
    stroke.lx = x; stroke.ly = y;
    sim.moveStroke(x, y);
  }
  requestRender();
});
const endStroke = e => {
  if (!stroke || e.pointerId !== stroke.id) return;
  sim.endStroke();
  if (stroke.moved < 1.5) { // fue solo un toque: no guardar en deshacer
    state.undo.pop();
    $('#btnUndo').disabled = !state.undo.length;
  }
  stroke = null;
  requestRender();
  afterChange();
};
canvas.addEventListener('pointerup', endStroke);
canvas.addEventListener('pointercancel', endStroke);

let changeTimer = 0;
function afterChange() {
  clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    const st = sim.stats();
    $('#emptyHint').classList.toggle('hide', st.mass > 0.5);
    $('#btnSplit').disabled = st.dollops < 0.6;
    $('#btnMix').disabled = st.mass <= 0.5;
    updateCounts();
  }, 30);
}

// ---------- Paleta ----------
// Se recorre solo con las flechas: así cualquier arrastre sobre un color lo toma.
const paletteEl = $('#palette');
const ghost = $('#ghost');
let page = 0;

function buildPalette() {
  PAINTS.forEach((p, i) => {
    const el = document.createElement('button');
    el.className = 'paint';
    el.dataset.id = p.id;
    el.setAttribute('aria-label', p.full);
    p.img = swatches ? swatches.make(p.rgb.map(v => v / 255), i, 132) : '';
    el.innerHTML = `<img alt="" src="${p.img}" draggable="false"><span class="cnt"></span>`;
    attachPaintGestures(el, p);
    paletteEl.appendChild(el);
  });
}
function setPage(n) {
  const per = paletteEl.parentElement.clientWidth >= 400 ? 6 : 4;
  const last = Math.ceil(PAINTS.length / per) - 1;
  page = Math.max(0, Math.min(last, n));
  paletteEl.style.setProperty('--per', per);
  paletteEl.style.transform = `translateX(${-100 * page}%)`;
  $('#palPrev').disabled = page === 0;
  $('#palNext').disabled = page === last;
  [...paletteEl.children].forEach((el, i) => { el.tabIndex = Math.floor(i / per) === page ? 0 : -1; });
}
$('#palPrev').addEventListener('click', () => setPage(page - 1));
$('#palNext').addEventListener('click', () => setPage(page + 1));

function updateCounts() {
  for (const el of paletteEl.children) {
    const n = state.counts[el.dataset.id] || 0;
    const c = el.querySelector('.cnt');
    c.classList.toggle('on', n > 0.01);
    if (n > 0.01) c.textContent = fmtParts(n);
  }
}
const fmtParts = n => String(Math.round(n * 100) / 100);

// tamaño en pantalla de la próxima gota
const dropPx = () => 2 * sim.radiusFor(state.amount) * inner.getBoundingClientRect().width / sim.W;

function showGhost(paint) {
  const d = dropPx() * 1.27; // la imagen trae aire alrededor de la gota
  ghost.style.width = ghost.style.height = d + 'px';
  ghost.style.margin = `${-d / 2}px 0 0 ${-d / 2}px`;
  ghost.innerHTML = `<img alt="" src="${paint.img}">`;
  ghost.classList.add('on');
}

function attachPaintGestures(el, paint) {
  let g = null;
  const lift = e => (e.pointerType === 'touch' ? 46 : 0); // que el dedo no tape la gota
  const move = e => { ghost.style.transform = `translate(${e.clientX}px, ${e.clientY - lift(e)}px)`; };
  el.addEventListener('pointerdown', e => {
    if (state.busy || !sim || g) return;
    g = { id: e.pointerId, x: e.clientX, y: e.clientY, drag: false };
    try { el.setPointerCapture(e.pointerId); } catch (_) {}
  });
  el.addEventListener('pointermove', e => {
    if (!g || e.pointerId !== g.id) return;
    if (!g.drag && Math.hypot(e.clientX - g.x, e.clientY - g.y) > 7) {
      g.drag = true;
      el.classList.add('lift');
      ghost.style.transition = 'opacity .15s';
      showGhost(paint);
      haptic();
    }
    if (g.drag) move(e);
  });
  const finish = (e, cancelled) => {
    if (!g || e.pointerId !== g.id) return;
    const drag = g.drag; g = null;
    el.classList.remove('lift');
    if (!drag) { if (!cancelled) dropCenter(el, paint); return; }
    ghost.classList.remove('on');
    if (cancelled) return;
    const r = canvas.getBoundingClientRect(), px = e.clientX, py = e.clientY - lift(e);
    if (px >= r.left && px <= r.right && py >= r.top && py <= r.bottom) addPaint(paint, ...toCell({ clientX: px, clientY: py }));
  };
  el.addEventListener('pointerup', e => finish(e, false));
  el.addEventListener('pointercancel', e => finish(e, true));
  el.addEventListener('click', e => { if (e.detail === 0) dropCenter(el, paint); }); // teclado
  el.addEventListener('contextmenu', e => e.preventDefault());
}

// un toque: la gota vuela al centro del lienzo
function dropCenter(el, paint) {
  if (state.busy || !sim) return;
  const [x, y] = sim.centerSpot();
  const from = el.getBoundingClientRect(), r = canvas.getBoundingClientRect();
  ghost.style.transition = 'none';
  showGhost(paint);
  ghost.style.transform = `translate(${from.left + from.width / 2}px, ${from.top + from.height / 2}px) scale(.6)`;
  ghost.getBoundingClientRect();
  ghost.style.transition = 'transform .28s cubic-bezier(.32,.72,0,1), opacity .12s';
  ghost.style.transform = `translate(${r.left + x * r.width / sim.W}px, ${r.top + y * r.height / sim.H}px)`;
  setTimeout(() => { ghost.classList.remove('on'); addPaint(paint, x, y); }, 260);
}

function addPaint(paint, x, y) {
  if (state.busy) return;
  pushUndo();
  sim.addDollop(x, y, paint.lat, state.amount);
  state.counts[paint.id] = (state.counts[paint.id] || 0) + state.amount;
  haptic();
  requestRender();
  afterChange();
}

// ---------- Cantidad de pintura por gota ----------
const amountEl = $('#amount');
let ringTimer = 0;
function setAmount(v, show) {
  state.amount = v;
  amountEl.value = v;
  const f = (v - amountEl.min) / (amountEl.max - amountEl.min);
  amountEl.style.setProperty('--p', `calc(14px + (100% - 28px) * ${f})`);
  if (!show || !sim) return;
  const ring = $('#amountRing');
  ring.style.width = ring.style.height = dropPx() + 'px';
  ring.classList.add('on');
  clearTimeout(ringTimer);
  ringTimer = setTimeout(() => ring.classList.remove('on'), 900);
}
amountEl.addEventListener('input', () => {
  setAmount(+amountEl.value, true);
  try { localStorage.setItem('shirel.amount', state.amount); } catch (_) {}
});

// ---------- Objetivo (color plano) ----------
function setTarget(t, save = true) {
  const rgb = C.hexToRgb(t.hex);
  const lab = C.oklab(rgb.map(v => v / 255));
  state.target = { ...t, hex: C.rgbToHex(rgb), lab };
  clearStroke();
  const sw = $('#tSwatch');
  sw.style.backgroundColor = state.target.hex;
  sw.classList.toggle('light-ink', lab[0] < 0.68);
  $('#tHex').textContent = state.target.hex;
  $('#tName').textContent = t.name || 'Tu color';
  if (save) try { localStorage.setItem('shirel.target', JSON.stringify({ hex: t.hex, name: t.name, recipe: t.recipe || null, mode: state.mode })); } catch (_) {}
}

function setSeg(seg, btn) {
  const pill = seg.querySelector('.seg-pill');
  seg.querySelectorAll('.seg-btn').forEach(b => b.classList.toggle('active', b === btn));
  pill.style.width = btn.offsetWidth + 'px';
  pill.style.transform = `translateX(${btn.offsetLeft - pill.offsetLeft}px)`;
}
function setMode(mode) {
  state.mode = mode;
  setSeg($('#seg'), $(`#seg [data-mode="${mode}"]`));
}
function newRandom() {
  if (state.busy) return;
  setMode('random'); setTarget(randomTarget()); haptic();
  wipe(); // color nuevo: lienzo limpio
}
$('#seg').addEventListener('click', e => {
  const b = e.target.closest('.seg-btn'); if (!b) return;
  if (b.dataset.mode === 'random') newRandom();
  else openPicker();
});

const inkFor = lab => (lab[0] < 0.68 ? '#fff' : '#1B1B1D');

// ---------- Pincel animado ----------
const brush = $('#brush');
function moveBrush(x, y, deg) { brush.style.transform = `translate(${x}px, ${y}px) rotate(${deg}deg)`; }

// Pincelada con el color mezclado sobre el color objetivo, para verlos juntos.
const strokeEl = $('#tStroke');
let strokeTimer = 0;
function clearStroke() {
  strokeEl.classList.add('off');
  clearTimeout(strokeTimer);
  strokeTimer = setTimeout(() => strokeEl.getContext('2d').clearRect(0, 0, strokeEl.width, strokeEl.height), 360);
}
function paintStroke(rgbF, hex) {
  const r = strokeEl.getBoundingClientRect(), dpr = Math.min(window.devicePixelRatio || 1, 2);
  strokeEl.width = Math.round(r.width * dpr); strokeEl.height = Math.round(r.height * dpr);
  clearTimeout(strokeTimer);
  strokeEl.classList.remove('off');
  const ctx = strokeEl.getContext('2d'), art = new BrushStroke(swatches, rgbF, r.width, r.height);
  if (calm) { art.draw(ctx, 1); return Promise.resolve(); }
  brush.style.setProperty('--tip', hex);
  const at = t => moveBrush(r.left + r.width * t, r.top + r.height * (art.centerY(t) + 0.05), -58 + 14 * t);
  at(0.03);
  brush.classList.add('on');
  return new Promise(res => {
    const t0 = performance.now() + 220, dur = 1050;
    const step = now => {
      const u = Math.min(1, Math.max(0, (now - t0) / dur)), e = u < 0.5 ? 2 * u * u : 1 - 2 * (1 - u) * (1 - u);
      const t = 0.03 + 0.93 * e;
      art.draw(ctx, u >= 1 ? 1 : t);
      at(t);
      if (u < 1) return requestAnimationFrame(step);
      brush.classList.remove('on');
      res();
    };
    requestAnimationFrame(step);
  });
}

// ---------- Mezclar solo ----------
// Un pincel da vueltas sobre el montón, junta la pintura y la deja pareja.
$('#btnMix').addEventListener('click', () => {
  if (!sim || state.busy || stroke) return;
  const st = sim.stats();
  if (!st.lat) return;
  state.busy = true;
  pushUndo();
  haptic();
  sim.settleLeft = 0;
  const { W, H } = sim, target = sim.puddle(st.mass), b = sim.planHalf().bbox;
  const finish = () => {
    sim.finger = null;
    sim.converge(st.lat, 1, target, 1);
    flushToScreen();
    brush.classList.remove('on');
    state.busy = false;
    haptic();
    afterChange();
    return true;
  };
  if (calm) { finish(); requestRender(); return; }
  const m = Math.min(W, H) * 0.44;
  const far = Math.min(m, Math.max(W / 2 - b.x0, b.x1 - W / 2, H / 2 - b.y0, b.y1 - H / 2) - sim.brush * 0.5);
  const near = Math.min(m, Math.max(sim.dollopR, Math.sqrt(st.mass / 1.32))) * 0.8;
  const r = canvas.getBoundingClientRect(), dir = Math.random() < 0.5 ? 1 : -1, a0 = Math.random() * 6.28;
  const pos = t => {
    const th = a0 + dir * t * Math.PI * 2 * 5.5, s = Math.min(1, t * 1.6);
    const rad = (Math.max(far, near) * (1 - s) + near * s) * (0.3 + 0.7 * Math.abs(Math.cos(th * 0.37)));
    return [W / 2 + Math.cos(th) * rad, H / 2 + Math.sin(th) * rad];
  };
  const place = (x, y, t) => moveBrush(r.left + x * r.width / W, r.top + y * r.height / H, -56 + 9 * Math.sin(t * 34));
  const f = C.latentToFloat(st.lat);
  brush.style.setProperty('--tip', C.rgbToHex(f.map(v => v * 255)));
  let last = 0;
  sim.beginStroke(...pos(0));
  place(...pos(0), 0);
  brush.classList.add('on');
  const t0 = performance.now(), dur = 2400;
  state.anim = now => {
    const t = Math.min(1, Math.max(0, (now - t0) / dur));
    for (let k = 1; k <= 4; k++) sim.moveStroke(...pos(last + (t - last) * k / 4));
    const dt = (t - last) * dur / 1000; last = t;
    const ramp = Math.max(0, t - 0.12);
    sim.converge(st.lat, 1 - Math.exp(-dt * ramp * 6), target, 1 - Math.exp(-dt * ramp * 7));
    place(...pos(t), t);
    if (t >= 1) return finish();
    flushToScreen();
    return false;
  };
  requestRender();
});

// ---------- Listo: pincelada y porcentaje ----------
$('#btnDone').addEventListener('click', async () => {
  if (!sim || state.busy || stroke) return;
  const st = sim.stats();
  if (!st.lat) { showToast('Primero agrega pintura y mézclala con el dedo.'); return; }
  const t = state.target;
  const f = C.latentToFloat(st.lat);
  const hex = C.rgbToHex(f.map(v => v * 255));
  const lab = C.oklab(f);
  const pct = C.matchPercent(C.deltaE(lab, t.lab));
  const mixed = sim.uniformity(st.lat) < 0.05;
  const verdict = pct >= 96 ? '¡Perfecto!' : pct >= 90 ? 'Muy cerca' : pct >= 75 ? 'Cerca' : 'Aún lejos';
  const notes = [];
  if (!mixed) notes.push('Todavía se ven <b>colores separados</b>: la pincelada muestra cómo quedaría bien mezclada.');
  const l0 = C.oklch(lab), lt = C.oklch(t.lab);
  if (pct < 96) {
    if (l0[0] < lt[0] - 0.04) notes.push('Tu mezcla quedó <b>más oscura</b> que el objetivo.');
    else if (l0[0] > lt[0] + 0.04) notes.push('Tu mezcla quedó <b>más clara</b> que el objetivo.');
    if (l0[1] < lt[1] - 0.03) notes.push('Le falta <b>intensidad</b>.');
    else if (l0[1] > lt[1] + 0.04) notes.push('Quedó <b>demasiado intensa</b>.');
    if (l0[1] > 0.03 && lt[1] > 0.03) {
      let dh = l0[2] - lt[2]; if (dh > 180) dh -= 360; if (dh < -180) dh += 360;
      if (Math.abs(dh) > 12) notes.push(`El tono se fue hacia el <b>${C.familyName(l0)}</b>.`);
    }
  }
  state.busy = true;
  haptic();
  await paintStroke(f, hex);
  if (!calm) await wait(450); // un momento para comparar a ojo antes del número
  state.busy = false;
  openInfo('Resultado', `
    <div class="compare">
      <div class="cmp" style="background:${t.hex};color:${inkFor(t.lab)}"><small>Objetivo</small><b>${t.name || ''} ${t.hex}</b></div>
      <div class="cmp" style="background:${hex};color:${inkFor(lab)}"><small>Tu mezcla</small><b>${hex}</b></div>
    </div>
    <div class="score"><span class="big-pct" id="resPct">${pct}%</span><span class="verdict wait${pct >= 90 ? ' ok' : ''}">${verdict}</span></div>
    ${notes.length ? `<p class="note reveal-in wait">${notes.join(' ')}</p>` : ''}
    <div class="result-row">
      <button class="nbtn" id="resRecipe">Ver receta</button>
      <button class="nbtn primary" id="resNext">Otro color</button>
    </div>`);
  countUp($('#resPct'), pct);
  $('#resRecipe').addEventListener('click', openRecipe);
  $('#resNext').addEventListener('click', () => {
    closeSheet($('#infoWrap'));
    if (state.mode === 'pick') openPicker(); else newRandom();
  });
});

function countUp(el, to) {
  const reveal = () => { document.querySelectorAll('#infoBody .wait').forEach(n => n.classList.remove('wait')); if (to >= 96) haptic(); };
  if (calm) return reveal();
  const t0 = performance.now() + 250, dur = 800;
  el.textContent = '0%';
  const step = now => {
    const u = Math.min(1, Math.max(0, (now - t0) / dur));
    el.textContent = Math.round(to * (1 - (1 - u) ** 3)) + '%';
    if (u < 1) requestAnimationFrame(step); else reveal();
  };
  requestAnimationFrame(step);
}

// ---------- Receta ----------
function openRecipe() {
  const t = state.target;
  let recipe = t.recipe, quality = t.quality ?? null;
  if (!recipe) {
    const s = solveRecipe(t.hex);
    recipe = s.recipe; quality = C.matchPercent(s.dE);
    t.recipe = recipe; t.quality = quality;
  }
  openInfo('Receta', `
    <div class="recipe-list blurred" id="recipeList">
      ${recipe.map(([id, parts]) => {
        const p = paintById[id];
        return `<div class="recipe-item"><img alt="" src="${p.img}"><div><div class="ri-name">${p.name}</div><div class="ri-full">${p.full}</div></div>
          <div class="ri-parts">${fmtParts(parts)}<small>${parts === 1 ? 'parte' : 'partes'}</small></div></div>`;
      }).join('')}
    </div>
    <button class="nbtn primary wide" id="revealBtn" style="margin-top:16px">Mostrar receta</button>`);
  $('#revealBtn').addEventListener('click', ev => { $('#recipeList').classList.remove('blurred'); ev.currentTarget.remove(); haptic(); });
}

// ---------- Partir ----------
$('#btnSplit').addEventListener('click', () => {
  if (state.busy || !sim || stroke) return;
  const plan = sim.planHalf();
  if (!plan) return;
  state.busy = true;
  pushUndo();
  sim.flush(); renderer.upload(sim.tex, 0, sim.H);
  const line = $('#knifeLine');
  const W = sim.W, H = sim.H, b = plan.bbox;
  if (plan.axis === 'x') {
    const x = plan.cut / W * 100;
    line.setAttribute('x1', x); line.setAttribute('x2', x);
    line.setAttribute('y1', Math.max(0, b.y0 / H * 100 - 6)); line.setAttribute('y2', Math.min(100, b.y1 / H * 100 + 6));
  } else {
    const y = plan.cut / H * 100;
    line.setAttribute('y1', y); line.setAttribute('y2', y);
    line.setAttribute('x1', Math.max(0, b.x0 / W * 100 - 6)); line.setAttribute('x2', Math.min(100, b.x1 / W * 100 + 6));
  }
  line.classList.remove('cut'); line.getBoundingClientRect(); line.classList.add('cut');
  setTimeout(() => {
    haptic();
    line.classList.remove('cut');
    const src = sim.tex.slice(), buf = new Float32Array(src.length);
    const size = plan.axis === 'x' ? W : H;
    const t0 = performance.now(), dur = 700;
    state.anim = now => {
      const t = Math.min(1, (now - t0) / dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const keepOff = plan.shift * e, discOff = keepOff + e * size * 1.05;
      buf.fill(0);
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const along = plan.axis === 'x' ? x : y;
        const o = (y * W + x) * 4;
        for (let piece = 0; piece < 2; piece++) {
          const keep = piece === 0, s = along - (keep ? keepOff : discOff);
          const s0 = Math.floor(s), fr = s - s0;
          for (let q = 0; q < 2; q++) {
            const si = s0 + q, w = q ? fr : 1 - fr;
            if (w <= 0 || si < 0 || si >= size) continue;
            if (keep ? si >= plan.cut : si < plan.cut) continue;
            const j = plan.axis === 'x' ? (y * W + si) * 4 : (si * W + x) * 4;
            buf[o] += src[j] * w; buf[o + 1] += src[j + 1] * w; buf[o + 2] += src[j + 2] * w; buf[o + 3] += src[j + 3] * w;
          }
        }
      }
      renderer.upload(buf, 0, H);
      if (t >= 1) {
        sim.applyHalf(plan);
        for (const k in state.counts) state.counts[k] /= 2;
        state.busy = false;
        afterChange();
        requestRender();
        return true;
      }
      return false;
    };
    requestRender();
  }, 470);
});

// ---------- Tirar toda la pintura ----------
// Una espátula cruza el lienzo y arrastra toda la pintura en un rollo que se
// va amontonando delante de la hoja hasta salir por el borde.
function wipe() {
  return new Promise(resolve => {
    if (!sim || state.busy) return resolve(false);
    if (sim.stats().mass <= 0.5) return resolve(false);
    state.busy = true;
    pushUndo();
    haptic();
    sim.flush(); renderer.upload(sim.tex, 0, sim.H);
    const W = sim.W, H = sim.H, W1 = W + 1;
    const src = sim.tex.slice(), buf = new Float32Array(src.length);
    // sumas acumuladas por fila: permiten comprimir la pintura conservando la cantidad
    const P = new Float32Array(H * W1 * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const a = (y * W1 + x) * 4, b = a + 4, s = (y * W + x) * 4;
      for (let c = 0; c < 4; c++) P[b + c] = P[a + c] + src[s + c];
    }
    const pre = (y, fx, c) => {
      if (fx <= 0) return 0;
      if (fx >= W) return P[(y * W1 + W) * 4 + c];
      const i = Math.floor(fx), f = fx - i, a = P[(y * W1 + i) * 4 + c];
      return a + (P[(y * W1 + i + 1) * 4 + c] - a) * f;
    };
    const slope = Math.tan(7 * Math.PI / 180);
    const start = -H * slope / 2 - 3, travel = W * 1.3 + H * slope + 6;
    const scr = $('#scraper');
    const cssPer = inner.getBoundingClientRect().width / W;
    scr.classList.add('on');
    const t0 = performance.now(), dur = 1500;
    state.anim = now => {
      const t = Math.min(1, (now - t0) / dur);
      const e = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
      const s = start + e * travel;
      scr.style.transform = `translateX(${s * cssPer}px) rotate(-7deg)`;
      for (let y = 0; y < H; y++) {
        const xb = s + slope * (y - H / 2);
        const w = 4 + 0.2 * Math.max(0, xb);
        for (let x = 0; x < W; x++) {
          const o = (y * W + x) * 4;
          if (x + 1 <= xb) { buf[o] = buf[o + 1] = buf[o + 2] = buf[o + 3] = 0; continue; }
          let r = 0, g = 0, b = 0, a = 0;
          // pintura aún no alcanzada
          if (x >= xb) { r = src[o]; g = src[o + 1]; b = src[o + 2]; a = src[o + 3]; }
          // rollo de pintura raspada delante de la hoja (más grueso pegado a ella)
          if (xb > 0 && x + 1 > xb && x < xb + w) {
            const u0 = Math.max(0, (x - xb) / w), u1 = Math.min(1, (x + 1 - xb) / w);
            const s0 = xb * Math.pow(u0, 0.65), s1 = xb * Math.pow(u1, 0.65);
            r += pre(y, s1, 0) - pre(y, s0, 0); g += pre(y, s1, 1) - pre(y, s0, 1);
            b += pre(y, s1, 2) - pre(y, s0, 2); a += pre(y, s1, 3) - pre(y, s0, 3);
          }
          buf[o] = r; buf[o + 1] = g; buf[o + 2] = b; buf[o + 3] = a;
        }
      }
      renderer.upload(buf, 0, H);
      if (t >= 1) {
        scr.classList.remove('on');
        sim.clear();
        state.counts = {};
        state.busy = false;
        afterChange();
        requestRender();
        resolve(true);
        return true;
      }
      return false;
    };
    requestRender();
  });
}
$('#btnClear').addEventListener('click', async () => {
  if (state.busy || !sim) return;
  if (!(await wipe())) showToast('El lienzo ya está limpio.');
});

$('#btnUndo').addEventListener('click', undo);

// ---------- Avisos ----------
let toastTimer = 0;
function showToast(html, ms = 3200) {
  const t = $('#toast');
  t.innerHTML = html;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}
$('#toast').addEventListener('click', () => $('#toast').classList.remove('show'));

// ---------- Hojas ----------
function openSheet(wrap) { wrap.classList.add('open'); wrap.setAttribute('aria-hidden', 'false'); }
function closeSheet(wrap) {
  wrap.classList.remove('open'); wrap.setAttribute('aria-hidden', 'true');
  if (wrap.id === 'infoWrap') clearStroke();
}
document.querySelectorAll('.sheet-wrap').forEach(w => w.addEventListener('click', e => {
  if (e.target.closest('[data-close]')) closeSheet(w);
}));
function openInfo(title, html) {
  $('#infoTitle').textContent = title;
  $('#infoBody').innerHTML = html;
  openSheet($('#infoWrap'));
}

// ---------- Selector de color ----------
const pk = { h: 20, s: 0.6, v: 0.8, preset: null };
const svCanvas = $('#pkSVc');
function drawSV() {
  const r = svCanvas.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  svCanvas.width = Math.max(1, r.width * dpr); svCanvas.height = Math.max(1, r.height * dpr);
  const ctx = svCanvas.getContext('2d');
  const hue = C.hsvToRgb(pk.h, 1, 1);
  ctx.fillStyle = `rgb(${hue.map(Math.round).join(',')})`;
  ctx.fillRect(0, 0, svCanvas.width, svCanvas.height);
  const gw = ctx.createLinearGradient(0, 0, svCanvas.width, 0);
  gw.addColorStop(0, '#fff'); gw.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = gw; ctx.fillRect(0, 0, svCanvas.width, svCanvas.height);
  const gb = ctx.createLinearGradient(0, 0, 0, svCanvas.height);
  gb.addColorStop(0, 'rgba(0,0,0,0)'); gb.addColorStop(1, '#000');
  ctx.fillStyle = gb; ctx.fillRect(0, 0, svCanvas.width, svCanvas.height);
}
function pkHex() { return pk.preset ? pk.preset.hex : C.rgbToHex(C.hsvToRgb(pk.h, pk.s, pk.v)); }
function syncPicker(fromInput = false) {
  const hex = pkHex();
  $('#pkPreview').style.background = hex;
  $('#pkUseDot').style.background = hex;
  $('#pkUseText').textContent = pk.preset ? `Usar ${pk.preset.name}` : 'Usar este color';
  if (!fromInput) $('#pkHex').value = hex;
  const sv = $('#pkSV'), hb = $('#pkHue');
  const k = $('#pkSVk');
  k.style.left = (5 + pk.s * (sv.clientWidth - 10)) + 'px';
  k.style.top = (5 + (1 - pk.v) * (sv.clientHeight - 10)) + 'px';
  k.style.background = hex;
  const hk = $('#pkHuek');
  hk.style.left = (pk.h / 360 * hb.clientWidth) + 'px';
  hk.style.background = C.rgbToHex(C.hsvToRgb(pk.h, 1, 1));
  document.querySelectorAll('.preset').forEach(p => p.classList.toggle('sel', pk.preset === PRESETS[+p.dataset.i]));
}
function dragArea(el, fn) {
  el.addEventListener('pointerdown', e => {
    el.setPointerCapture(e.pointerId);
    const move = ev => { const r = el.getBoundingClientRect(); fn(Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height))); };
    move(e);
    const up = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up); el.removeEventListener('pointercancel', up); };
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
  });
}
dragArea($('#pkSV'), (x, y) => { pk.s = x; pk.v = 1 - y; pk.preset = null; syncPicker(); });
dragArea($('#pkHue'), x => { pk.h = Math.min(359.9, x * 360); pk.preset = null; drawSV(); syncPicker(); });
$('#pkHex').addEventListener('input', e => {
  let v = e.target.value.toUpperCase().replace(/[^0-9A-F#]/g, '');
  if (!v.startsWith('#')) v = '#' + v.replace(/#/g, '');
  e.target.value = v.slice(0, 7);
  const rgb = C.hexToRgb(v);
  if (rgb && v.length === 7) { [pk.h, pk.s, pk.v] = C.rgbToHsv(rgb); pk.preset = null; drawSV(); syncPicker(true); }
});
function buildPresets() {
  const grid = $('#pkGrid');
  grid.innerHTML = PRESETS.map((p, i) => `<button class="preset" data-i="${i}" data-hex="${p.hex}">
    <span class="sw" style="background:${p.hex}"></span><span class="pn">${p.name}</span><span class="ph">${p.hex}</span>
    <span class="check"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg></span></button>`).join('');
  grid.addEventListener('click', e => {
    const b = e.target.closest('.preset'); if (!b) return;
    const p = PRESETS[+b.dataset.i];
    [pk.h, pk.s, pk.v] = C.rgbToHsv(C.hexToRgb(p.hex));
    pk.preset = p;
    drawSV(); syncPicker(); haptic();
  });
}
function openPicker() {
  if (state.target) {
    [pk.h, pk.s, pk.v] = C.rgbToHsv(C.hexToRgb(state.target.hex));
    pk.preset = PRESETS.find(p => p.hex === state.target.hex) || null;
  }
  $('#pickView').classList.add('open');
  $('#pickView').setAttribute('aria-hidden', 'false');
  $('#app').classList.add('behind');
  requestAnimationFrame(() => { drawSV(); syncPicker(); });
}
function closePicker() {
  $('#pickView').classList.remove('open');
  $('#pickView').setAttribute('aria-hidden', 'true');
  $('#app').classList.remove('behind');
}
$('#pkBack').addEventListener('click', closePicker);
$('#pkUse').addEventListener('click', () => {
  const hex = pkHex(), p = pk.preset;
  setMode('pick');
  setTarget({ hex, name: p ? p.name : 'Color elegido', recipe: p ? p.recipe.map(r => [...r]) : null });
  closePicker();
  haptic();
  setTimeout(wipe, 350); // color nuevo: lienzo limpio
});

// ---------- Inicio ----------
document.addEventListener('gesturestart', e => e.preventDefault());

// App web instalable (Compartir → Agregar a inicio) y disponible sin conexión.
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
}

buildPalette();
buildPresets();
let resizeTimer = 0;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { layout(); setMode(state.mode); setPage(page); }, 120);
});

requestAnimationFrame(() => {
  layout();
  let saved = null;
  try { saved = JSON.parse(localStorage.getItem('shirel.target') || 'null'); } catch (_) {}
  state.mode = saved?.mode === 'pick' ? 'pick' : 'random';
  setMode(state.mode);
  setTarget(saved && C.hexToRgb(saved.hex) ? saved : randomTarget());
  afterChange();
  setPage(0);
  let amt = 1;
  try { amt = +localStorage.getItem('shirel.amount') || 1; } catch (_) {}
  setAmount(amt, false);
});
