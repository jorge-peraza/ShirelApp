// Simulación de pintura sobre una rejilla.
// Cada celda guarda dos capas: la base (lo que ya está en el lienzo) y la de
// encima (gotas recién puestas, que tapan lo de abajo hasta que el dedo las
// revuelve). Cada capa tiene espesor (h) y pigmento en el espacio latente de
// Mixbox (7 valores). Mezclar = promedio de latentes ponderado por cantidad.
//
// La imagen (tex) tiene el doble de definición que la rejilla. Las gotas sin
// revolver se guardan ya dibujadas en fino (ov) y se muestran así donde fresh = 1;
// donde el dedo pasó, la imagen sale de la rejilla.
import { latentToFloat } from './color.js';

const L7 = 7;
const EPS = 0.0015;
export const K = 2; // celdas de imagen por celda de simulación

export class PaintSim {
  constructor(W, H) { this.alloc(W, H); }

  alloc(W, H) {
    this.W = W; this.H = H;
    const n = W * H;
    this.lat = new Float32Array(n * L7); this.h = new Float32Array(n);   // base
    this.latT = new Float32Array(n * L7); this.hT = new Float32Array(n); // encima
    this.tw = W * K; this.th = H * K;
    this.tex = new Float32Array(n * K * K * 4); // imagen: rgb premultiplicado por el espesor, a = espesor
    this.ov = new Float32Array(n * K * K * 4);  // gotas intactas, dibujadas en fino
    this.fresh = new Float32Array(n);           // cuánto se ve de ov en cada celda (0..1)
    this.raw = new Float32Array(n * 4);         // lo mismo que tex pero en la rejilla
    this.pass = new Float32Array(this.tw * H * 4);
    const m = Math.min(W, H);
    this.brush = Math.max(6, Math.round(m * 0.075));
    this.dollopR = Math.max(8, m * 0.1);
    this.unitMass = Math.PI * this.dollopR * this.dollopR * 0.383; // una gota normal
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

  // Actualiza la imagen de las celdas modificadas. Devuelve filas [y0, y1] a subir.
  flush() {
    const d = this.dirty;
    if (!d) return null;
    this.dirty = null;
    const { W, H, tw, lat, h, latT, hT, raw, pass, tex, ov, fresh } = this;
    for (let y = d.y0; y <= d.y1; y++) {
      for (let x = d.x0; x <= d.x1; x++) {
        const i = y * W + x, t = i * 4;
        let hb = h[i], ht = hT[i];
        if (hb <= EPS) hb = h[i] = 0;
        if (ht <= EPS) ht = hT[i] = 0;
        if (hb + ht === 0) { raw[t] = raw[t + 1] = raw[t + 2] = raw[t + 3] = 0; continue; }
        let r = 0, g = 0, b = 0;
        const a = ht > 0 ? (hb > 0 ? 1 - Math.exp(-ht * 16) : 1) : 0;
        if (a < 0.995) { const c = latentToFloat(lat, i * L7); r = c[0] * (1 - a); g = c[1] * (1 - a); b = c[2] * (1 - a); }
        if (a > 0) { const c = latentToFloat(latT, i * L7); const k = a < 0.995 ? a : 1; r += c[0] * k; g += c[1] * k; b += c[2] * k; }
        // los montones muy altos se comprimen solo al dibujar
        const hh = (hb > 2 ? 3 - Math.exp(2 - hb) : hb) + ht;
        raw[t] = r * hh; raw[t + 1] = g * hh; raw[t + 2] = b * hh; raw[t + 3] = hh;
      }
    }
    // ampliar al doble con B-spline (primero filas, luego columnas)
    const x0 = Math.max(0, d.x0 - 2), x1 = Math.min(W - 1, d.x1 + 2), y0 = Math.max(0, d.y0 - 2), y1 = Math.min(H - 1, d.y1 + 2);
    const cx = v => (v < 0 ? 0 : v >= W ? W - 1 : v), cy = v => (v < 0 ? 0 : v >= H ? H - 1 : v);
    for (let y = Math.max(0, y0 - 2); y <= Math.min(H - 1, y1 + 2); y++) for (let x = x0; x <= x1; x++) {
      const r = y * W, m2 = (r + cx(x - 2)) * 4, m1 = (r + cx(x - 1)) * 4, c = (r + x) * 4, p1 = (r + cx(x + 1)) * 4, p2 = (r + cx(x + 2)) * 4;
      const o = (y * tw + x * 2) * 4;
      if (raw[m2 + 3] + raw[m1 + 3] + raw[c + 3] + raw[p1 + 3] + raw[p2 + 3] === 0) { pass.fill(0, o, o + 8); continue; }
      for (let k = 0; k < 4; k++) {
        pass[o + k] = B0 * raw[m2 + k] + B1 * raw[m1 + k] + B2 * raw[c + k] + B3 * raw[p1 + k];
        pass[o + 4 + k] = B3 * raw[m1 + k] + B2 * raw[c + k] + B1 * raw[p1 + k] + B0 * raw[p2 + k];
      }
    }
    const row = tw * 4;
    for (let y = y0; y <= y1; y++) {
      const a = cy(y - 2) * row, b = cy(y - 1) * row, c = y * row, e = cy(y + 1) * row, f = cy(y + 2) * row;
      const top = y * 2 * row, bot = top + row;
      for (let q = x0 * 8, end = x1 * 8 + 8; q < end; q++) {
        tex[top + q] = B0 * pass[a + q] + B1 * pass[b + q] + B2 * pass[c + q] + B3 * pass[e + q];
        tex[bot + q] = B3 * pass[b + q] + B2 * pass[c + q] + B1 * pass[e + q] + B0 * pass[f + q];
      }
      // encima, las gotas intactas en fino (con transición suave hacia lo revuelto)
      const r = y * W, ru = cy(y - 1) * W, rd = cy(y + 1) * W;
      for (let x = x0; x <= x1; x++) {
        const xl = cx(x - 1), xr = cx(x + 1), m = fresh[r + x];
        if (m + fresh[ru + x] + fresh[rd + x] + fresh[r + xl] + fresh[r + xr] <= 0) continue;
        for (let s = 0; s < 4; s++) {
          const nx = s & 1 ? xr : xl, ny = s & 2 ? rd : ru;
          const w = 0.5625 * m + 0.1875 * (fresh[r + nx] + fresh[ny + x]) + 0.0625 * fresh[ny + nx];
          if (w <= 0) continue;
          const o = ((y * 2 + (s >> 1)) * tw + x * 2 + (s & 1)) * 4;
          for (let k = 0; k < 4; k++) tex[o + k] += (ov[o + k] - tex[o + k]) * w;
        }
      }
    }
    return [y0 * K, (y1 + 1) * K];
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
    this.flush(); // tex debe estar al día: la gota se dibuja sobre lo que se ve
    const blob = makeBlob(this.radiusFor(amount) * K), n = blob.n;
    const f = amount * this.unitMass * K * K / blob.mass;
    const { W, H, tw, th, h, lat, hT, latT, tex, ov, fresh } = this;
    const fx = Math.round(cx * K - n / 2), fy = Math.round(cy * K - n / 2);
    const rgb = latentToFloat(L);
    // altura media de lo que queda debajo: la gota se asienta sobre ella
    let su = 0, sw = 0;
    const each = fn => {
      for (let v = Math.max(0, -fy); v < Math.min(n, th - fy); v++) for (let u = Math.max(0, -fx); u < Math.min(n, tw - fx); u++) {
        const hh = blob.data[v * n + u] * f;
        if (hh > 0) fn(fx + u, fy + v, hh);
      }
    };
    each((x, y, hh) => { const a = tex[(y * tw + x) * 4 + 3]; su += a * hh; sw += hh; });
    const under = sw > 0 ? su / sw : 0;
    // lo que se ve alrededor pasa tal cual a la capa fina, para que no cambie en nada
    const x0 = Math.max(0, (fx >> 1) - 3), y0 = Math.max(0, (fy >> 1) - 3), x1 = Math.min(W - 1, ((fx + n) >> 1) + 3), y1 = Math.min(H - 1, ((fy + n) >> 1) + 3);
    for (let y = y0 * K; y < (y1 + 1) * K; y++) ov.set(tex.subarray((y * tw + x0 * K) * 4, (y * tw + (x1 + 1) * K) * 4), (y * tw + x0 * K) * 4);
    const add = new Float32Array((x1 - x0 + 1) * (y1 - y0 + 1)), aw = x1 - x0 + 1;
    each((x, y, hh) => {
      const o = (y * tw + x) * 4, a0 = ov[o + 3];
      const cover = a0 > 0.02 ? smooth(0.03, 0.16, hh) : 1; // borde nítido pero sin escalones
      const sink = smooth(0.05, 0.45, hh);                  // el relieve viejo no se marca a través
      const a1 = a0 + (under - a0) * sink + hh;
      for (let k = 0; k < 3; k++) { const c = a0 > 0 ? ov[o + k] / a0 : rgb[k]; ov[o + k] = (c + (rgb[k] - c) * cover) * a1; }
      ov[o + 3] = a1;
      add[((y >> 1) - y0) * aw + (x >> 1) - x0] += hh / (K * K);
    });
    // la misma gota en la rejilla: con esto trabajan el dedo y las cuentas
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const i = y * W + x, hh = add[(y - y0) * aw + x - x0];
      // solo la gota y su orilla pasan a verse en fino; más allá ov ya es copia de lo visible
      const q = (y - y0) * aw + x - x0;
      if (hh > 0 || (x > x0 && add[q - 1] > 0) || (x < x1 && add[q + 1] > 0) || (y > y0 && add[q - aw] > 0) || (y < y1 && add[q + aw] > 0)) fresh[i] = 1;
      if (hh <= EPS) continue;
      if (hT[i] > EPS) blend(lat, h, i, latT, i * L7, hT[i]); // la gota anterior pasa abajo
      hT[i] = hh;
      for (let k = 0; k < L7; k++) latT[i * L7 + k] = L[k];
    }
    this.mark(x0 - 1, y0 - 1, x1 + 1, y1 + 1);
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
      if (this.fresh[i] > 0) this.fresh[i] = Math.min(this.fresh[i], 1 - smooth(0, 0.3, fall));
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
  // El pincel hace trazos reales (los mismos del dedo); esto solo acompaña:
  // empareja el color hacia el promedio y le pasa al pincel la pintura que quedó
  // regada fuera de su círculo, para que la deje dentro.
  gather(avg, k, cx, cy, R, kOut) {
    const { W, H, h, lat, hT, latT, fresh, finger: f } = this;
    let got = 0, x0 = W, y0 = H, x1 = 0, y1 = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (h[i] <= 0 && hT[i] <= 0 && fresh[i] <= 0) continue;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      fresh[i] = fresh[i] < 0.02 ? 0 : fresh[i] * 0.86;
      const o = i * L7;
      for (let c = 0; c < L7; c++) { lat[o + c] += (avg[c] - lat[o + c]) * k; latT[o + c] += (avg[c] - latT[o + c]) * k; }
      let out = kOut * smooth(R, R * 1.1, Math.hypot(x - cx, y - cy));
      if (out > 0 && h[i] + hT[i] < 0.03) out = 1; // sin rastros sueltos
      if (out > 0) { got += (h[i] + hT[i]) * out; h[i] *= 1 - out; hT[i] *= 1 - out; }
    }
    if (f && got > 0) {
      const t = f.h + got;
      for (let c = 0; c < L7; c++) f.lat[c] = (f.lat[c] * f.h + avg[c] * got) / t;
      f.h = t;
    }
    if (x1 >= x0) this.mark(x0, y0, x1, y1);
  }

  // ---------- Consultas ----------
  stats() {
    const { h, hT } = this;
    let mass = 0, cx = 0, cy = 0; const L = [0, 0, 0, 0, 0, 0, 0];
    for (const [lat, hh] of [[this.lat, h], [this.latT, hT]]) for (let i = 0; i < hh.length; i++) {
      const v = hh[i];
      if (v <= EPS) continue;
      mass += v; cx += v * (i % this.W); cy += v * Math.floor(i / this.W);
      for (let k = 0; k < L7; k++) L[k] += lat[i * L7 + k] * v;
    }
    if (mass > 0) for (let k = 0; k < L7; k++) L[k] /= mass;
    return { mass, cx: cx / (mass || 1), cy: cy / (mass || 1), lat: mass > 0 ? L : null, dollops: mass / this.unitMass };
  }

  // ---------- Estado ----------
  // Solo se guarda el recuadro con pintura, para no gastar memoria en el teléfono.
  snapshot() {
    const { W, H, h, hT } = this;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (h[y * W + x] + hT[y * W + x] + this.fresh[y * W + x] > 0) {
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const s = { W, H, x0, y0, w: Math.max(0, x1 - x0 + 1), hgt: Math.max(0, y1 - y0 + 1) };
    const n = s.w * s.hgt;
    s.lat = new Float32Array(n * L7); s.h = new Float32Array(n); s.latT = new Float32Array(n * L7); s.hT = new Float32Array(n);
    s.fresh = new Float32Array(n); s.ov = new Float32Array(n * K * K * 4);
    for (let y = 0; y < s.hgt; y++) {
      const a = (y0 + y) * W + x0, b = a + s.w, d = y * s.w;
      s.fresh.set(this.fresh.subarray(a, b), d);
      for (let r = 0; r < K; r++) { const q = (((y0 + y) * K + r) * this.tw + x0 * K) * 4; s.ov.set(this.ov.subarray(q, q + s.w * K * 4), (y * K + r) * s.w * K * 4); }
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
      this.fresh.set(s.fresh.subarray(a, b), d);
      for (let r = 0; r < K; r++) { this.ov.set(s.ov.subarray(((y * K + r) * s.w * K + cx * K) * 4, ((y * K + r) * s.w * K + (cx + len) * K) * 4), ((ny * K + r) * this.tw + (ox + cx) * K) * 4); }
      this.h.set(s.h.subarray(a, b), d); this.hT.set(s.hT.subarray(a, b), d);
      this.lat.set(s.lat.subarray(a * L7, b * L7), d * L7); this.latT.set(s.latT.subarray(a * L7, b * L7), d * L7);
    }
  }
  clear() {
    this.h.fill(0); this.hT.fill(0); this.lat.fill(0); this.latT.fill(0);
    this.fresh.fill(0); this.ov.fill(0);
    this.finger = null; this.markAll();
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
    const next = { lat: new Float32Array(n * L7), h: new Float32Array(n), latT: new Float32Array(n * L7), hT: new Float32Array(n), fresh: new Float32Array(n), ov: new Float32Array(n * K * K * 4) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const sx = plan.axis === 'x' ? x - plan.shift : x, sy = plan.axis === 'y' ? y - plan.shift : y;
      if (sx < 0 || sy < 0 || sx >= W || sy >= H || (plan.axis === 'x' ? sx : sy) >= plan.cut) continue;
      const i = y * W + x, j = sy * W + sx;
      next.h[i] = this.h[j]; next.hT[i] = this.hT[j]; next.fresh[i] = this.fresh[j];
      if (this.fresh[j] > 0) for (let r = 0; r < K; r++) { const q = ((sy * K + r) * this.tw + sx * K) * 4; next.ov.set(this.ov.subarray(q, q + K * 4), ((y * K + r) * this.tw + x * K) * 4); }
      for (let k = 0; k < L7; k++) { next.lat[i * L7 + k] = this.lat[j * L7 + k]; next.latT[i * L7 + k] = this.latT[j * L7 + k]; }
    }
    Object.assign(this, next);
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

// Cordón de pintura en espiral que sube hacia una punta (como al exprimir el tubo).
export function makeBlob(R, rnd = Math.random) {
  const n = Math.ceil(R * 1.02) * 2 + 6, c = (n - 1) / 2;
  const w = R * 0.4;
  const a0 = rnd() * Math.PI * 2, dir = rnd() < 0.5 ? 1 : -1;
  const turns = 1.7 + rnd() * 0.5;
  const N = 30, pts = [];
  for (let k = 0; k <= N; k++) {
    const t = k / N;
    const ang = a0 + dir * t * Math.PI * 2 * turns;
    const rr = R * 0.56 * (1 - 0.78 * t) * (1 + 0.06 * Math.sin(t * 17 + a0));
    pts.push({
      x: c + Math.cos(ang) * rr, y: c + Math.sin(ang) * rr * 0.92,
      h: 0.5 + 0.55 * t,                                              // cada vuelta queda encima de la anterior
      wf: Math.min(1, t * 7) * (t > 0.82 ? 1 - (t - 0.82) * 3.2 : 1), // extremos afilados
    });
  }
  let a = new Float32Array(n * n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    let best = 0;
    if (Math.hypot(x - c, y - c) > R * 1.01) continue;
    for (let k = 0; k < N; k++) {
      const p = pts[k], q = pts[k + 1];
      const vx = q.x - p.x, vy = q.y - p.y, l2 = vx * vx + vy * vy || 1;
      let s = ((x - p.x) * vx + (y - p.y) * vy) / l2;
      s = s < 0 ? 0 : s > 1 ? 1 : s;
      const ww = w * (p.wf + (q.wf - p.wf) * s);
      if (ww <= 0.3) continue;
      const dx = x - (p.x + vx * s), dy = y - (p.y + vy * s), d2 = (dx * dx + dy * dy) / (ww * ww);
      if (d2 >= 1) continue;
      best = Math.max(best, (p.h + (q.h - p.h) * s) * Math.pow(1 - d2, 0.42)); // redondeado, con lados firmes
    }
    const dc = Math.hypot(x - c, y - c) / (R * 0.66); // base bajo el rollo
    if (dc < 1) best = Math.max(best, 0.3 * Math.pow(1 - dc * dc, 0.5));
    a[y * n + x] = best;
  }
  // suavizado mínimo: quita los escalones del contorno sin borrar la forma
  for (let pass = 0; pass < 2; pass++) {
    const b = new Float32Array(n * n);
    for (let y = 1; y < n - 1; y++) for (let x = 1; x < n - 1; x++) {
      const i = y * n + x;
      b[i] = (4 * a[i] + 2 * (a[i - 1] + a[i + 1] + a[i - n] + a[i + n]) + a[i - n - 1] + a[i - n + 1] + a[i + n - 1] + a[i + n + 1]) / 16;
    }
    a = b;
  }
  let mass = 0;
  for (let i = 0; i < a.length; i++) mass += a[i];
  return { n, data: a, mass };
}

// pesos del B-spline cúbico para puntos a 1/4 de celda del centro
const B0 = 1 / 384, B1 = 121 / 384, B2 = 235 / 384, B3 = 27 / 384;

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}
