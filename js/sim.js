// Simulación de pintura sobre una rejilla.
// Cada celda guarda: cantidad de pintura (h = espesor) y el pigmento en el
// espacio latente de Mixbox (7 valores). Mezclar = promedio ponderado de
// latentes por cantidad, que es como Mixbox modela la mezcla sustractiva.
import { latentToFloat, oklab } from './color.js';

const L7 = 7;
const EPS = 0.0015;

export class PaintSim {
  constructor(W, H) {
    this.alloc(W, H);
  }

  alloc(W, H) {
    this.W = W; this.H = H;
    this.lat = new Float32Array(W * H * L7);
    this.h = new Float32Array(W * H);
    this.tex = new Float32Array(W * H * 4); // rgb premultiplicado por h, a = h
    this.brush = Math.max(6, Math.round(Math.min(W, H) * 0.075));
    this.dollopR = Math.max(8, Math.round(Math.min(W, H) * 0.1));
    this.dollopMass = this.estimateDollopMass();
    this.markAll();
  }

  estimateDollopMass() {
    // integral aproximada del perfil de la gota (ver addDollop)
    const r = this.dollopR;
    return Math.PI * r * r * 0.52;
  }

  markAll() { this.dirty = { x0: 0, y0: 0, x1: this.W - 1, y1: this.H - 1 }; }
  mark(x0, y0, x1, y1) {
    x0 = Math.max(0, x0 | 0); y0 = Math.max(0, y0 | 0);
    x1 = Math.min(this.W - 1, Math.ceil(x1)); y1 = Math.min(this.H - 1, Math.ceil(y1));
    const d = this.dirty;
    if (!d) this.dirty = { x0, y0, x1, y1 };
    else { d.x0 = Math.min(d.x0, x0); d.y0 = Math.min(d.y0, y0); d.x1 = Math.max(d.x1, x1); d.y1 = Math.max(d.y1, y1); }
  }

  // Actualiza la textura de las celdas modificadas. Devuelve filas [y0, y1] a subir.
  flush() {
    const d = this.dirty;
    if (!d) return null;
    this.dirty = null;
    const { W, lat, h, tex } = this;
    for (let y = d.y0; y <= d.y1; y++) {
      for (let x = d.x0; x <= d.x1; x++) {
        const i = y * W + x, t = i * 4, hh = h[i];
        if (hh > EPS) {
          const c = latentToFloat(lat, i * L7);
          tex[t] = c[0] * hh; tex[t + 1] = c[1] * hh; tex[t + 2] = c[2] * hh; tex[t + 3] = hh;
        } else {
          h[i] = 0;
          tex[t] = tex[t + 1] = tex[t + 2] = tex[t + 3] = 0;
        }
      }
    }
    return [d.y0, d.y1 + 1];
  }

  deposit(i, L, Loff, dh) {
    if (dh <= 0) return;
    const h0 = this.h[i], nh = h0 + dh, a = h0 / nh, b = dh / nh, o = i * L7, lat = this.lat;
    for (let k = 0; k < L7; k++) lat[o + k] = lat[o + k] * a + L[Loff + k] * b;
    this.h[i] = nh;
  }

  // Pintura recién salida del tubo: un cordón enrollado que mantiene su forma
  // (el acrílico "heavy body" no se escurre como una salsa).
  addDollop(cx, cy, L, scale = 1) {
    const coil = makeCoil(cx, cy, this.dollopR * scale);
    const { W, H } = this;
    const b = coil.bbox;
    const x0 = Math.max(0, Math.floor(b[0])), x1 = Math.min(W - 1, Math.ceil(b[2]));
    const y0 = Math.max(0, Math.floor(b[1])), y1 = Math.min(H - 1, Math.ceil(b[3]));
    let mass = 0;
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const hh = coil.at(x, y);
      if (hh <= 0) continue;
      this.deposit(y * W + x, L, 0, hh);
      mass += hh;
    }
    if (scale === 1 && mass > 0) this.dollopMass = this.dollopMass * 0.5 + mass * 0.5;
    this.mark(x0, y0, x1, y1);
  }

  // Lugar libre cerca del centro para soltar una gota.
  findSpot() {
    const { W, H, h } = this;
    const R = this.dollopR;
    let best = null, bestScore = Infinity;
    for (let k = 0; k < 90; k++) {
      const ang = k * 2.39996, rad = Math.sqrt(k / 90) * Math.min(W, H) * 0.42;
      const cx = W / 2 + Math.cos(ang) * rad * (W / Math.min(W, H)) * 0.95;
      const cy = H / 2 + Math.sin(ang) * rad * (H / Math.min(W, H)) * 0.9;
      if (cx < R * 1.3 || cy < R * 1.3 || cx > W - R * 1.3 || cy > H - R * 1.3) continue;
      let over = 0;
      for (let y = -R; y <= R; y += 3) for (let x = -R; x <= R; x += 3) {
        if (x * x + y * y > R * R * 1.4) continue;
        over += h[((cy + y) | 0) * W + ((cx + x) | 0)];
      }
      const score = over * 4 + rad * 0.02;
      if (score < bestScore) { bestScore = score; best = [cx, cy]; }
    }
    if (!best) best = [W / 2, H / 2];
    return [best[0] + (Math.random() - 0.5) * 4, best[1] + (Math.random() - 0.5) * 4];
  }

  // ---------- Mezcla con el dedo ----------
  beginStroke(x, y) {
    this.finger = { lat: new Float32Array(L7), h: 0, x, y, dx: 0, dy: 0, moved: 0 };
    const n = 48; this.streaks = new Float32Array(n);
    for (let i = 0; i < n; i++) this.streaks[i] = Math.random();
    // la huella del dedo levanta un poco de pintura al apoyar
  }

  moveStroke(x, y) {
    const f = this.finger;
    if (!f) return;
    const dx = x - f.x, dy = y - f.y, dist = Math.hypot(dx, dy);
    if (dist < 0.25) return;
    const step = Math.max(0.6, this.brush * 0.22);
    const n = Math.ceil(dist / step);
    const ux = dx / dist, uy = dy / dist;
    // dirección suavizada (para las vetas)
    f.dx = f.dx * 0.5 + ux * 0.5; f.dy = f.dy * 0.5 + uy * 0.5;
    const dl = Math.hypot(f.dx, f.dy) || 1;
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      this.stamp(f.x + dx * t, f.y + dy * t, f.dx / dl, f.dy / dl);
    }
    f.x = x; f.y = y; f.moved += dist;
  }

  streak(v) { // ruido 1D suave para las vetas del dedo
    const n = this.streaks.length;
    const p = (v * 0.5 + 0.5) * (n - 1) * 0.85 + 3;
    const i = Math.floor(p), fr = p - i;
    const a = this.streaks[((i % n) + n) % n], b = this.streaks[(((i + 1) % n) + n) % n];
    const s = fr * fr * (3 - 2 * fr);
    return a + (b - a) * s;
  }

  stamp(px, py, ux, uy) {
    const f = this.finger, R = this.brush, { W, H, h, lat } = this;
    const x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(W - 1, Math.ceil(px + R));
    const y0 = Math.max(0, Math.floor(py - R)), y1 = Math.min(H - 1, Math.ceil(py + R));
    if (x0 > x1 || y0 > y1) return;
    const cap = Math.PI * R * R * 1.1;
    const kp = 0.55 / (1 + f.h / cap);
    // fase 1: el dedo levanta pintura (más en el centro, con vetas)
    let pick = 0;
    const acc = f.lat;
    let accH = f.h;
    const tmp = this._tmp || (this._tmp = new Float32Array(L7));
    for (let k = 0; k < L7; k++) tmp[k] = acc[k] * accH;
    let wSum = 0;
    const cells = this._cells || (this._cells = []);
    cells.length = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const dx = x - px, dy = y - py, d2 = (dx * dx + dy * dy) / (R * R);
        if (d2 >= 1) continue;
        const lateral = (-dx * uy + dy * ux) / R;
        const along = (dx * ux + dy * uy) / R;
        const st = this.streak(lateral);
        const i = y * W + x;
        const fall = 1 - d2;
        const wp = fall * fall * (0.15 + 0.85 * st);
        const hh = h[i];
        if (hh > 0) {
          const p = kp * wp * hh;
          const o = i * L7;
          for (let k = 0; k < L7; k++) tmp[k] += lat[o + k] * p;
          h[i] = hh - p;
          pick += p;
        }
        // peso de depósito: más hacia los bordes (crestas) y hacia delante
        const d = Math.sqrt(d2);
        const ring = 0.15 + 0.85 * smooth(0.45, 0.9, d);
        const wd = fall * ring * smooth(1.0, 0.8, d) * (0.45 + 0.55 * st) * (0.8 + 0.35 * Math.max(0, along));
        cells.push(i, wd);
        wSum += wd;
      }
    }
    accH += pick;
    if (accH > 1e-6) for (let k = 0; k < L7; k++) acc[k] = tmp[k] / accH;
    // fase 2: el dedo deja parte de lo que lleva
    const D = accH * 0.2;
    if (D > 1e-6 && wSum > 0) {
      for (let c = 0; c < cells.length; c += 2) {
        this.deposit(cells[c], acc, 0, D * cells[c + 1] / wSum);
      }
      accH -= D;
    }
    f.h = accH;
    const bb = f.bb;
    if (!bb) f.bb = [x0, y0, x1, y1];
    else { bb[0] = Math.min(bb[0], x0); bb[1] = Math.min(bb[1], y0); bb[2] = Math.max(bb[2], x1); bb[3] = Math.max(bb[3], y1); }
    this.mark(x0, y0, x1, y1);
  }

  endStroke() {
    const f = this.finger;
    if (!f) return;
    // lo que queda en el dedo se suelta al levantarlo
    if (f.h > 1e-4) {
      const R = this.brush * 0.8, { W, H } = this;
      const x0 = Math.max(0, Math.floor(f.x - R)), x1 = Math.min(W - 1, Math.ceil(f.x + R));
      const y0 = Math.max(0, Math.floor(f.y - R)), y1 = Math.min(H - 1, Math.ceil(f.y + R));
      const list = []; let ws = 0;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const d2 = ((x - f.x) ** 2 + (y - f.y) ** 2) / (R * R);
        if (d2 >= 1) continue;
        const w = (1 - d2) ** 2; list.push(y * W + x, w); ws += w;
      }
      if (ws > 0) for (let c = 0; c < list.length; c += 2) this.deposit(list[c], f.lat, 0, f.h * list[c + 1] / ws);
      this.mark(x0, y0, x1, y1);
    }
    // bordes limpios: las películas casi invisibles se secan/absorben
    if (f.bb) {
      const [x0, y0, x1, y1] = f.bb, { W, h } = this;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        if (h[i] > 0 && h[i] < 0.012) h[i] = 0;
      }
      this.mark(x0, y0, x1, y1);
    }
    this.finger = null;
  }

  // ---------- Consultas ----------
  stats() {
    const { h, lat } = this;
    let mass = 0, cov = 0;
    const L = [0, 0, 0, 0, 0, 0, 0];
    for (let i = 0; i < h.length; i++) {
      const hh = h[i];
      if (hh <= EPS) continue;
      mass += hh; if (hh > 0.02) cov++;
      const o = i * L7;
      for (let k = 0; k < L7; k++) L[k] += lat[o + k] * hh;
    }
    if (mass > 0) for (let k = 0; k < L7; k++) L[k] /= mass;
    return { mass, coverage: cov / h.length, lat: mass > 0 ? L : null, dollops: mass / this.dollopMass };
  }

  // Qué tan pareja está la mezcla: distancia media (OKLab) de cada zona al color promedio.
  uniformity(avgLat) {
    const { h, lat } = this;
    const avg = oklab(latentToFloat(avgLat));
    const step = Math.max(1, Math.floor(h.length / 4000));
    let sum = 0, wsum = 0;
    for (let i = 0; i < h.length; i += step) {
      const hh = h[i];
      if (hh < 0.05) continue;
      const c = oklab(latentToFloat(lat, i * L7));
      sum += Math.hypot(c[0] - avg[0], c[1] - avg[1], c[2] - avg[2]) * hh;
      wsum += hh;
    }
    return wsum > 0 ? sum / wsum : 0;
  }

  sample(cx, cy, r) {
    const { W, H, h, lat } = this;
    const L = [0, 0, 0, 0, 0, 0, 0]; let m = 0;
    for (let y = Math.max(0, Math.floor(cy - r)); y <= Math.min(H - 1, Math.ceil(cy + r)); y++)
      for (let x = Math.max(0, Math.floor(cx - r)); x <= Math.min(W - 1, Math.ceil(cx + r)); x++) {
        if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) continue;
        const i = y * W + x, hh = h[i];
        if (hh <= 0.01) continue;
        m += hh;
        for (let k = 0; k < L7; k++) L[k] += lat[i * L7 + k] * hh;
      }
    if (m <= 0) return null;
    for (let k = 0; k < L7; k++) L[k] /= m;
    return L;
  }

  // ---------- Estado ----------
  snapshot() { return { lat: this.lat.slice(), h: this.h.slice(), W: this.W, H: this.H }; }
  restore(s) {
    if (s.W !== this.W || s.H !== this.H) { this.resizeFrom(s); return; }
    this.lat.set(s.lat); this.h.set(s.h); this.markAll();
  }
  clear() { this.lat.fill(0); this.h.fill(0); this.markAll(); }

  // Reescalar (p.ej. al girar el teléfono) conservando la pintura, centrada.
  resizeTo(W2, H2) {
    const old = { lat: this.lat, h: this.h, W: this.W, H: this.H };
    this.alloc(W2, H2);
    this.resizeFrom(old);
  }
  resizeFrom(old) {
    const { W, H } = this;
    if (old.W === W && old.H === H) { this.lat.set(old.lat); this.h.set(old.h); this.markAll(); return; }
    const ox = ((W - old.W) / 2) | 0, oy = ((H - old.H) / 2) | 0;
    this.lat.fill(0); this.h.fill(0);
    for (let y = 0; y < old.H; y++) for (let x = 0; x < old.W; x++) {
      const nx = x + ox, ny = y + oy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const i = ny * W + nx, j = y * old.W + x;
      this.h[i] = old.h[j];
      for (let k = 0; k < L7; k++) this.lat[i * L7 + k] = old.lat[j * L7 + k];
    }
    this.markAll();
  }

  // ---------- Partir a la mitad ----------
  // Corte perpendicular al lado más largo del montón, donde queda la mitad de la masa.
  planHalf() {
    const { W, H, h } = this;
    let x0 = W, x1 = 0, y0 = H, y1 = 0, mass = 0;
    const colM = new Float64Array(W), rowM = new Float64Array(H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const hh = h[y * W + x];
      if (hh <= 0.01) continue;
      mass += hh; colM[x] += hh; rowM[y] += hh;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (mass <= 0) return null;
    const axis = (x1 - x0) >= (y1 - y0) ? 'x' : 'y';
    const arr = axis === 'x' ? colM : rowM;
    let acc = 0, cut = 0;
    for (let i = 0; i < arr.length; i++) { acc += arr[i]; if (acc >= mass / 2) { cut = i + 0.5; break; } }
    // centro de la mitad que se conserva (la primera) para re-centrarla
    let m = 0, c = 0;
    for (let i = 0; i < arr.length && i < cut; i++) { m += arr[i]; c += arr[i] * i; }
    const keepCenter = m > 0 ? c / m : cut / 2;
    const size = axis === 'x' ? W : H;
    return { axis, cut, keepCenter, shift: Math.round(size / 2 - keepCenter), bbox: { x0, x1, y0, y1 } };
  }

  applyHalf(plan) {
    const { W, H } = this;
    const lat = new Float32Array(this.lat.length), h = new Float32Array(this.h.length);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = plan.axis === 'x' ? x - plan.shift : x;
      const sy = plan.axis === 'y' ? y - plan.shift : y;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) continue;
      const along = plan.axis === 'x' ? sx : sy;
      if (along >= plan.cut) continue;
      const i = y * W + x, j = sy * W + sx;
      h[i] = this.h[j];
      for (let k = 0; k < L7; k++) lat[i * L7 + k] = this.lat[j * L7 + k];
    }
    this.lat = lat; this.h = h; this.markAll();
  }
}

// Cordón de pintura en espiral que sube hacia una punta (forma típica al exprimir el tubo).
export function makeCoil(cx, cy, R, rnd = Math.random) {
  const w = R * 0.4;
  const a0 = rnd() * Math.PI * 2, dir = rnd() < 0.5 ? 1 : -1;
  const turns = 1.7 + rnd() * 0.5;
  const N = 30, pts = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const ang = a0 + dir * t * Math.PI * 2 * turns;
    const rr = R * 0.56 * (1 - 0.78 * t) * (1 + 0.06 * Math.sin(t * 17 + a0));
    pts.push({
      x: cx + Math.cos(ang) * rr, y: cy + Math.sin(ang) * rr * 0.92,
      h: 0.5 + 0.55 * t,                                     // cada vuelta queda encima de la anterior
      wf: Math.min(1, t * 7) * (t > 0.82 ? 1 - (t - 0.82) * 3.2 : 1), // extremos afilados
    });
  }
  const reach = R * 0.56 + w + 1;
  return {
    bbox: [cx - reach, cy - reach, cx + reach, cy + reach],
    at(x, y) {
      let best = 0;
      for (let k = 0; k < N; k++) {
        const p = pts[k], q = pts[k + 1];
        const vx = q.x - p.x, vy = q.y - p.y, l2 = vx * vx + vy * vy || 1;
        let s = ((x - p.x) * vx + (y - p.y) * vy) / l2;
        s = s < 0 ? 0 : s > 1 ? 1 : s;
        const dx = x - (p.x + vx * s), dy = y - (p.y + vy * s);
        const ww = w * (p.wf + (q.wf - p.wf) * s);
        if (ww <= 0.3) continue;
        const d2 = (dx * dx + dy * dy) / (ww * ww);
        if (d2 >= 1) continue;
        const hp = p.h + (q.h - p.h) * s;
        const v = hp * Math.pow(1 - d2, 0.42); // perfil redondeado con lados firmes
        if (v > best) best = v;
      }
      // base bajo el rollo
      const dc = Math.hypot(x - cx, y - cy) / (R * 0.66);
      if (dc < 1) best = Math.max(best, 0.3 * Math.pow(1 - dc * dc, 0.5));
      return best;
    },
  };
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
