// Simulación de pintura sobre una rejilla.
// Cada celda guarda dos capas: la base (lo que ya está en el lienzo) y la de
// encima (gotas recién puestas, que tapan lo de abajo hasta que el dedo las
// revuelve). Cada capa tiene espesor (h) y pigmento en el espacio latente de
// Mixbox (7 valores). Mezclar = promedio de latentes ponderado por cantidad.
import { latentToFloat, oklab } from './color.js';

const L7 = 7;
const EPS = 0.0015;
const FLOW_H = 0.85; // espesor a partir del cual la base se desparrama por su peso

export class PaintSim {
  constructor(W, H) { this.alloc(W, H); }

  alloc(W, H) {
    this.W = W; this.H = H;
    const n = W * H;
    this.lat = new Float32Array(n * L7); this.h = new Float32Array(n);   // base
    this.latT = new Float32Array(n * L7); this.hT = new Float32Array(n); // encima
    this.tex = new Float32Array(n * 4); // rgb premultiplicado por el espesor, a = espesor
    const m = Math.min(W, H);
    this.brush = Math.max(6, Math.round(m * 0.075));
    this.dollopR = Math.max(8, m * 0.115);
    this.unitMass = Math.PI * this.dollopR * this.dollopR * 0.5; // una gota normal
    this.settleLeft = 0;
    this.finger = null;
    this.markAll();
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
    const { W, lat, h, latT, hT, tex } = this;
    for (let y = d.y0; y <= d.y1; y++) {
      for (let x = d.x0; x <= d.x1; x++) {
        const i = y * W + x, t = i * 4;
        let hb = h[i], ht = hT[i];
        if (hb <= EPS) hb = h[i] = 0;
        if (ht <= EPS) ht = hT[i] = 0;
        if (hb + ht === 0) { tex[t] = tex[t + 1] = tex[t + 2] = tex[t + 3] = 0; continue; }
        let r = 0, g = 0, b = 0;
        const a = ht > 0 ? (hb > 0 ? 1 - Math.exp(-ht * 16) : 1) : 0;
        if (a < 0.995) { const c = latentToFloat(lat, i * L7); r = c[0] * (1 - a); g = c[1] * (1 - a); b = c[2] * (1 - a); }
        if (a > 0) { const c = latentToFloat(latT, i * L7); const k = a < 0.995 ? a : 1; r += c[0] * k; g += c[1] * k; b += c[2] * k; }
        const hh = hb + ht;
        tex[t] = r * hh; tex[t + 1] = g * hh; tex[t + 2] = b * hh; tex[t + 3] = hh;
      }
    }
    return [d.y0, d.y1 + 1];
  }

  // agrega pintura a la capa visible de la celda
  deposit(i, L, off, dh) {
    if (dh <= 0) return;
    if (this.hT[i] > EPS) blend(this.latT, this.hT, i, L, off, dh);
    else blend(this.lat, this.h, i, L, off, dh);
  }

  // ---------- Gota ----------
  radiusFor(amount) { return this.dollopR * Math.pow(amount, 0.4); }

  // Cae encima de lo que haya. amount = 1 es una gota normal; la masa es exacta.
  addDollop(cx, cy, L, amount = 1) {
    const blob = makeBlob(this.radiusFor(amount));
    const f = amount * this.unitMass / blob.mass;
    const { W, H, h, lat, hT, latT } = this;
    const ox = Math.round(cx - blob.n / 2), oy = Math.round(cy - blob.n / 2);
    for (let v = 0; v < blob.n; v++) for (let u = 0; u < blob.n; u++) {
      const hh = blob.data[v * blob.n + u] * f;
      const x = ox + u, y = oy + v;
      if (hh <= EPS || x < 0 || y < 0 || x >= W || y >= H) continue;
      const i = y * W + x;
      if (hT[i] > EPS) blend(lat, h, i, latT, i * L7, hT[i]); // la gota anterior pasa abajo
      hT[i] = hh;
      for (let k = 0; k < L7; k++) latT[i * L7 + k] = L[k];
    }
    // la gota aplasta lo de abajo: sin esto el relieve viejo se marca como grietas
    const x0 = Math.max(1, ox), y0 = Math.max(1, oy), x1 = Math.min(W - 2, ox + blob.n), y1 = Math.min(H - 2, oy + blob.n);
    for (let pass = 0; pass < 10; pass++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x;
      if (hT[i] <= 0.02) continue;
      for (const j of [i + 1, i + W]) {
        if (hT[j] <= 0.02) continue;
        const q = 0.24 * (h[i] - h[j]);
        if (q > 0) { blend(lat, h, j, lat, i * L7, q); h[i] -= q; } else if (q < 0) { blend(lat, h, i, lat, j * L7, -q); h[j] += q; }
      }
    }
    this.seat(cx, cy, this.radiusFor(amount));
    this.settleLeft = 26;
  }

  // Rellena por debajo el hueco que queda en la orilla de la gota nueva, para que
  // descanse sobre las otras y no parezca recortada.
  seat(cx, cy, R) {
    const { W, H, h, lat, hT } = this, out = R * 1.45;
    const x0 = Math.max(1, Math.floor(cx - out)), y0 = Math.max(1, Math.floor(cy - out));
    const x1 = Math.min(W - 2, Math.ceil(cx + out)), y1 = Math.min(H - 2, Math.ceil(cy + out));
    for (let pass = 0; pass < 14; pass++) for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x, a = h[i] + hT[i];
      if (a <= EPS) continue;
      const near = 0.2 * smooth(out, R * 1.05, Math.hypot(x - cx, y - cy)); // se desvanece: sin recuadro
      if (near <= 0) continue;
      for (const j of [i + 1, i + W]) {
        const b = h[j] + hT[j];
        const thin = Math.min(h[i], h[j]);
        if (thin <= 0.03) continue; // no engordar la orilla: saldría en escalones
        const q = near * smooth(0.03, 0.25, thin) * smooth(0.55, 0.12, Math.min(hT[i], hT[j])) * (h[i] + hT[i] - b);
        if (q > 0) { const m = Math.min(q, h[i] * 0.5); blend(lat, h, j, lat, i * L7, m); h[i] -= m; }
        else { const m = Math.min(-q, h[j] * 0.5); blend(lat, h, i, lat, j * L7, m); h[j] -= m; }
      }
    }
    this.mark(x0, y0, x1, y1);
  }

  // Un paso de asentamiento: lo que está muy apilado empuja la base hacia los lados.
  settle() {
    if (this.settleLeft <= 0) return false;
    this.settleLeft--;
    const { W, H, h, lat } = this;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      if (h[y * W + x] > FLOW_H) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    }
    if (x1 < 0) { this.settleLeft = 0; return false; }
    const rev = this.settleLeft & 1; // alternar el recorrido evita que se cargue a un lado
    const nb = rev ? [1, W, -1, -W] : [-W, -1, W, 1];
    for (let yy = y0; yy <= y1; yy++) for (let xx = x0; xx <= x1; xx++) {
      const x = rev ? x1 - (xx - x0) : xx, y = rev ? y1 - (yy - y0) : yy;
      const i = y * W + x;
      if (h[i] <= FLOW_H) continue;
      for (const o of nb) {
        const j = i + o, q = 0.2 * (h[i] - Math.max(h[j], FLOW_H));
        if (q <= 0) continue;
        blend(lat, h, j, lat, i * L7, q);
        h[i] -= q;
      }
    }
    this.mark(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
    return this.settleLeft > 0;
  }

  // Punto pegado al centro sin repetir lugar: el 75 % de la gota, como mínimo,
  // queda dentro del círculo central.
  centerSpot() {
    this._ang = (this._ang ?? Math.random() * 6.28) + 2.39996 + (Math.random() - 0.5) * 0.5;
    const d = this.dollopR * (0.26 + 0.12 * Math.random());
    return [this.W / 2 + Math.cos(this._ang) * d, this.H / 2 + Math.sin(this._ang) * d];
  }

  // ---------- Mezcla con el dedo ----------
  beginStroke(x, y) {
    this.finger = { lat: new Float32Array(L7), h: 0, x, y, dx: 0, dy: 0 };
    const n = 48; this.streaks = new Float32Array(n);
    for (let i = 0; i < n; i++) this.streaks[i] = Math.random();
  }

  moveStroke(x, y) {
    const f = this.finger;
    if (!f) return;
    const dx = x - f.x, dy = y - f.y, dist = Math.hypot(dx, dy);
    if (dist < 0.25) return;
    const n = Math.ceil(dist / Math.max(0.6, this.brush * 0.22));
    // dirección suavizada (para las vetas)
    f.dx = f.dx * 0.5 + dx / dist * 0.5; f.dy = f.dy * 0.5 + dy / dist * 0.5;
    const dl = Math.hypot(f.dx, f.dy) || 1;
    for (let s = 1; s <= n; s++) this.stamp(f.x + dx * s / n, f.y + dy * s / n, f.dx / dl, f.dy / dl);
    f.x = x; f.y = y;
  }

  streak(v) { // ruido 1D suave para las vetas del dedo
    const n = this.streaks.length;
    const p = (v * 0.5 + 0.5) * (n - 1) * 0.85 + 3;
    const i = Math.floor(p), fr = p - i;
    const a = this.streaks[((i % n) + n) % n], b = this.streaks[(((i + 1) % n) + n) % n];
    return a + (b - a) * fr * fr * (3 - 2 * fr);
  }

  stamp(px, py, ux, uy) {
    const f = this.finger, R = this.brush, { W, H, h, lat, hT, latT } = this;
    const x0 = Math.max(0, Math.floor(px - R)), x1 = Math.min(W - 1, Math.ceil(px + R));
    const y0 = Math.max(0, Math.floor(py - R)), y1 = Math.min(H - 1, Math.ceil(py + R));
    if (x0 > x1 || y0 > y1) return;
    const kp = 0.55 / (1 + f.h / (Math.PI * R * R * 1.1));
    const tmp = this._tmp || (this._tmp = new Float32Array(L7));
    for (let k = 0; k < L7; k++) tmp[k] = f.lat[k] * f.h;
    let pick = 0, wSum = 0;
    const cells = this._cells || (this._cells = []);
    cells.length = 0;
    // fase 1: el dedo revuelve las dos capas y levanta pintura (con vetas)
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const dx = x - px, dy = y - py, d2 = (dx * dx + dy * dy) / (R * R);
      if (d2 >= 1) continue;
      const st = this.streak((-dx * uy + dy * ux) / R), along = (dx * ux + dy * uy) / R;
      const i = y * W + x, o = i * L7, fall = 1 - d2;
      const wp = fall * fall * (0.15 + 0.85 * st);
      let cover = 1;
      if (hT[i] > EPS) {
        const m = hT[i] < 0.05 ? hT[i] : hT[i] * smooth(0, 0.4, fall); // bajo el dedo no quedan capas: así no deja mancha
        blend(lat, h, i, latT, o, m); hT[i] -= m;
        const p = kp * wp * hT[i];
        for (let k = 0; k < L7; k++) tmp[k] += latT[o + k] * p;
        hT[i] -= p; pick += p;
        cover = Math.exp(-hT[i] * 4); // lo de abajo casi no se alcanza
      }
      if (h[i] > 0) {
        const p = kp * wp * h[i] * cover;
        for (let k = 0; k < L7; k++) tmp[k] += lat[o + k] * p;
        h[i] -= p; pick += p;
      }
      // depósito: más hacia los bordes (crestas) y hacia delante
      const d = Math.sqrt(d2);
      const wd = fall * (0.15 + 0.85 * smooth(0.45, 0.9, d)) * smooth(1.0, 0.8, d) * (0.45 + 0.55 * st) * (0.8 + 0.35 * Math.max(0, along));
      cells.push(i, wd); wSum += wd;
    }
    let load = f.h + pick;
    if (load > 1e-6) for (let k = 0; k < L7; k++) f.lat[k] = tmp[k] / load;
    // fase 2: el dedo deja parte de lo que lleva
    const D = load * 0.2;
    if (D > 1e-6 && wSum > 0) {
      for (let c = 0; c < cells.length; c += 2) this.deposit(cells[c], f.lat, 0, D * cells[c + 1] / wSum);
      load -= D;
    }
    f.h = load;
    const bb = f.bb;
    if (!bb) f.bb = [x0, y0, x1, y1];
    else { bb[0] = Math.min(bb[0], x0); bb[1] = Math.min(bb[1], y0); bb[2] = Math.max(bb[2], x1); bb[3] = Math.max(bb[3], y1); }
    this.mark(x0, y0, x1, y1);
  }

  endStroke() {
    const f = this.finger;
    if (!f) return;
    const { W, H, h, hT } = this;
    // lo que queda en el dedo se suelta al levantarlo
    if (f.h > 1e-4) {
      const R = this.brush * 0.8;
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
    // bordes limpios: las películas casi invisibles se absorben
    if (f.bb) {
      const [x0, y0, x1, y1] = f.bb;
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const i = y * W + x;
        if (h[i] + hT[i] < 0.012) h[i] = hT[i] = 0;
        else if (hT[i] > 0 && hT[i] < 0.1 && h[i] > 0.05) { blend(this.lat, h, i, this.latT, i * L7, hT[i]); hT[i] = 0; } // restos sueltos
      }
      this.mark(x0, y0, x1, y1);
    }
    this.finger = null;
  }

  // ---------- Mezcla automática ----------
  // Forma final: una sola plasta en el centro con los surcos circulares del pincel.
  puddle(mass) {
    const { W, H } = this, out = new Float32Array(W * H);
    const m = Math.min(W, H);
    const R = Math.min(m * 0.44, Math.max(this.dollopR * 0.9, Math.sqrt(mass / (Math.PI * 0.42))));
    const a = [0, 1, 2, 3].map(() => Math.random() * 6.28);
    let sum = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const dx = x - W / 2, dy = y - H / 2, r = Math.hypot(dx, dy);
      if (r > R * 1.2) continue;
      const th = Math.atan2(dy, dx);
      const d = r / (R * (1 + 0.05 * Math.sin(2 * th + a[0]) + 0.035 * Math.sin(3 * th + a[1]) + 0.015 * Math.sin(7 * th + a[2])));
      if (d >= 1) continue;
      const sw = d * 10 - th + 0.4 * Math.sin(2 * th + a[3]); // espiral ancha del pincel
      const groove = 0.055 * Math.sin(sw) + 0.022 * Math.sin(sw * 2 + a[0]) + 0.012 * Math.sin(sw * 5 + a[1]);
      const v = Math.pow(1 - d ** 5, 0.5) * (0.8 + groove * smooth(0.02, 0.2, d) + 0.07 * smooth(0.55, 0.9, d));
      out[y * W + x] = v; sum += v;
    }
    const f = mass / (sum || 1);
    for (let i = 0; i < out.length; i++) out[i] *= f;
    return out;
  }

  // Acerca el color de todo al promedio (k) y la forma a la plasta final (kh).
  converge(avg, k, target, kh) {
    const { h, lat, hT, latT } = this;
    for (let i = 0; i < h.length; i++) {
      const g = target[i];
      if (h[i] <= 0 && hT[i] <= 0 && g <= 0) continue;
      const o = i * L7, fresh = h[i] <= EPS;
      for (let c = 0; c < L7; c++) {
        lat[o + c] = fresh ? avg[c] : lat[o + c] + (avg[c] - lat[o + c]) * k;
        latT[o + c] += (avg[c] - latT[o + c]) * k;
      }
      h[i] += (g - h[i]) * kh;
      hT[i] *= 1 - kh;
    }
    this.markAll();
  }

  // ---------- Consultas ----------
  stats() {
    const { h, hT } = this;
    let mass = 0; const L = [0, 0, 0, 0, 0, 0, 0];
    for (const [lat, hh] of [[this.lat, h], [this.latT, hT]]) for (let i = 0; i < hh.length; i++) {
      const v = hh[i];
      if (v <= EPS) continue;
      mass += v;
      for (let k = 0; k < L7; k++) L[k] += lat[i * L7 + k] * v;
    }
    if (mass > 0) for (let k = 0; k < L7; k++) L[k] /= mass;
    return { mass, lat: mass > 0 ? L : null, dollops: mass / this.unitMass };
  }

  // Qué tan pareja está la mezcla: distancia media (OKLab) de cada zona al promedio.
  uniformity(avgLat) {
    const avg = oklab(latentToFloat(avgLat));
    let sum = 0, wsum = 0;
    for (const [lat, hh] of [[this.lat, this.h], [this.latT, this.hT]]) for (let i = 0; i < hh.length; i += 9) {
      if (hh[i] < 0.04) continue;
      const c = oklab(latentToFloat(lat, i * L7));
      sum += Math.hypot(c[0] - avg[0], c[1] - avg[1], c[2] - avg[2]) * hh[i];
      wsum += hh[i];
    }
    return wsum > 0 ? sum / wsum : 0;
  }

  // ---------- Estado ----------
  // Solo se guarda el recuadro con pintura, para no gastar memoria en el teléfono.
  snapshot() {
    const { W, H, h, hT } = this;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (h[y * W + x] + hT[y * W + x] > 0) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const s = { W, H, x0, y0, w: Math.max(0, x1 - x0 + 1), hgt: Math.max(0, y1 - y0 + 1) };
    const n = s.w * s.hgt;
    s.lat = new Float32Array(n * L7); s.h = new Float32Array(n); s.latT = new Float32Array(n * L7); s.hT = new Float32Array(n);
    for (let y = 0; y < s.hgt; y++) {
      const a = (y0 + y) * W + x0, b = a + s.w, d = y * s.w;
      s.h.set(h.subarray(a, b), d); s.hT.set(hT.subarray(a, b), d);
      s.lat.set(this.lat.subarray(a * L7, b * L7), d * L7); s.latT.set(this.latT.subarray(a * L7, b * L7), d * L7);
    }
    return s;
  }

  // Si el lienzo cambió de tamaño, la pintura se conserva centrada.
  restore(s) {
    this.clear();
    const { W, H } = this;
    const ox = s.x0 + ((W - s.W) >> 1), oy = s.y0 + ((H - s.H) >> 1);
    const cx = Math.max(0, -ox), len = Math.min(s.w, W - ox) - cx;
    if (len <= 0) return;
    for (let y = 0; y < s.hgt; y++) {
      const ny = y + oy;
      if (ny < 0 || ny >= H) continue;
      const a = y * s.w + cx, b = a + len, d = ny * W + ox + cx;
      this.h.set(s.h.subarray(a, b), d); this.hT.set(s.hT.subarray(a, b), d);
      this.lat.set(s.lat.subarray(a * L7, b * L7), d * L7); this.latT.set(s.latT.subarray(a * L7, b * L7), d * L7);
    }
  }
  clear() {
    this.h.fill(0); this.hT.fill(0); this.lat.fill(0); this.latT.fill(0);
    this.settleLeft = 0; this.finger = null; this.markAll();
  }
  resizeTo(W2, H2) { const s = this.snapshot(); this.alloc(W2, H2); this.restore(s); }

  // ---------- Partir ----------
  // Corte perpendicular al lado más largo del montón, donde queda la mitad de la masa.
  planHalf() {
    const { W, H, h, hT } = this;
    let x0 = W, x1 = 0, y0 = H, y1 = 0, mass = 0;
    const colM = new Float64Array(W), rowM = new Float64Array(H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const v = h[y * W + x] + hT[y * W + x];
      if (v <= 0.01) continue;
      mass += v; colM[x] += v; rowM[y] += v;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    if (mass <= 0) return null;
    const axis = (x1 - x0) >= (y1 - y0) ? 'x' : 'y';
    const arr = axis === 'x' ? colM : rowM;
    let acc = 0, cut = 0;
    for (let i = 0; i < arr.length; i++) { acc += arr[i]; if (acc >= mass / 2) { cut = i + 0.5; break; } }
    let m = 0, c = 0;
    for (let i = 0; i < arr.length && i < cut; i++) { m += arr[i]; c += arr[i] * i; }
    const size = axis === 'x' ? W : H;
    return { axis, cut, shift: Math.round(size / 2 - (m > 0 ? c / m : cut / 2)), bbox: { x0, x1, y0, y1 } };
  }

  applyHalf(plan) {
    const { W, H } = this, n = W * H;
    const next = { lat: new Float32Array(n * L7), h: new Float32Array(n), latT: new Float32Array(n * L7), hT: new Float32Array(n) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = plan.axis === 'x' ? x - plan.shift : x, sy = plan.axis === 'y' ? y - plan.shift : y;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H || (plan.axis === 'x' ? sx : sy) >= plan.cut) continue;
      const i = y * W + x, j = sy * W + sx;
      next.h[i] = this.h[j]; next.hT[i] = this.hT[j];
      for (let k = 0; k < L7; k++) { next.lat[i * L7 + k] = this.lat[j * L7 + k]; next.latT[i * L7 + k] = this.latT[j * L7 + k]; }
    }
    Object.assign(this, next);
    this.settleLeft = 0;
    this.markAll();
  }
}

// mezcla dh de pintura L en la celda i de una capa
function blend(lat, h, i, L, off, dh) {
  if (dh <= 0) return;
  const h0 = h[i], nh = h0 + dh, a = h0 / nh, b = dh / nh, o = i * L7;
  for (let k = 0; k < L7; k++) lat[o + k] = lat[o + k] * a + L[off + k] * b;
  h[i] = nh;
}

// Gota de acrílico recién salida del tubo: montículo liso de contorno irregular,
// un pliegue apenas insinuado y la punta que se dobla al separar el tubo. Se genera en una rejilla propia y se
// suaviza, para que se vea viscosa y no geométrica.
export function makeBlob(R, rnd = Math.random) {
  const n = Math.ceil(R * 2.5) + 4, c = (n - 1) / 2;
  let a = new Float32Array(n * n);
  const p = Array.from({ length: 8 }, () => rnd() * 6.283);
  const dir = rnd() < 0.5 ? 1 : -1;
  // punta: nace cerca del centro y se dobla hacia un lado
  const ta = rnd() * 6.283, bend = (rnd() < 0.5 ? 1 : -1) * (1.1 + rnd() * 0.7);
  const tip = [];
  let tx = c + Math.cos(ta + 2.4) * R * 0.14, ty = c + Math.sin(ta + 2.4) * R * 0.14;
  for (let k = 0; k <= 12; k++) {
    const t = k / 12, ang = ta + bend * t;
    tip.push([tx, ty, R * (0.30 * Math.pow(1 - t, 0.8) + 0.07), 0.54 * (1 - t * 0.5)]);
    tx += Math.cos(ang) * R * 0.038; ty += Math.sin(ang) * R * 0.038;
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = x - c, dy = y - c, th = Math.atan2(dy, dx), r = Math.hypot(dx, dy);
    const edge = R * (0.95 + 0.06 * Math.sin(2 * th + p[0]) + 0.05 * Math.sin(3 * th + p[1]) + 0.022 * Math.sin(5 * th + p[2]) + 0.012 * Math.sin(9 * th + p[3]));
    const d = r / edge;
    if (d >= 1) continue;
    // cuerpo
    let v = 0.62 * Math.pow(1 - Math.pow(d, 2.6), 0.5);
    // un solo pliegue ancho y suave, donde el chorro dio la vuelta
    const turn = (dir * th + p[4]) / 6.283, w = turn - Math.floor(turn);
    const dd = (d - (0.62 - 0.26 * w)) / 0.24;
    v += 0.12 * Math.exp(-dd * dd) * smooth(0, 0.35, w) * smooth(1, 0.55, w);
    // punta
    let peak = 0;
    for (const [qx, qy, qr, qh] of tip) {
      const q = Math.hypot(x - qx, y - qy) / qr;
      if (q < 2.2) peak = Math.max(peak, qh * Math.exp(-q * q * 1.1));
    }
    v += peak * 0.85;
    a[y * n + x] = v;
  }
  // tensión superficial
  for (let pass = 0; pass < Math.max(3, Math.round(R / 5)); pass++) {
    const b = new Float32Array(n * n);
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
      const i = y * n + x;
      if (a[i] <= 0) continue;
      let s = a[i] * 4, w = 4;
      for (const o of [-1, 1, -n, n]) { s += a[i + o] * 1.5; w += 1.5; } // la orilla también se redondea
      b[i] = s / w;
    }
    a = b;
  }
  let mass = 0;
  for (let i = 0; i < a.length; i++) mass += a[i];
  return { n, data: a, mass };
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
