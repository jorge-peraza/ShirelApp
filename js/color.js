// Utilidades de color: hex, OKLab/OKLCh y diferencia de color.
// La mezcla de pigmentos la hace Mixbox (vendor/mixbox.js) en su espacio latente.

const mb = window.mixbox;
export const LATENT = mb.LATENT_SIZE; // 7

export function hexToRgb(hex) {
  let h = String(hex).trim().replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  if (!/^[0-9a-f]{6}$/i.test(h)) return null;
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

export function rgbToHex(rgb) {
  return '#' + rgb.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function latentOf(hexOrRgb) {
  const rgb = typeof hexOrRgb === 'string' ? hexToRgb(hexOrRgb) : hexOrRgb;
  return mb.rgbToLatent(rgb[0], rgb[1], rgb[2]);
}

const scratch = [0, 0, 0, 0, 0, 0, 0];
// Convierte un latente (array o Float32Array con offset) a sRGB 0..1
export function latentToFloat(lat, off = 0) {
  for (let i = 0; i < 7; i++) scratch[i] = lat[off + i];
  return mb.latentToFloatRgb(scratch);
}
export function latentToRgb255(lat, off = 0) {
  const f = latentToFloat(lat, off);
  return [f[0] * 255, f[1] * 255, f[2] * 255];
}

// Mezcla de varios latentes con pesos (partes)
export function mixLatents(list) {
  const out = [0, 0, 0, 0, 0, 0, 0];
  let tot = 0;
  for (const [lat, w] of list) {
    if (w <= 0) continue;
    tot += w;
    for (let i = 0; i < 7; i++) out[i] += lat[i] * w;
  }
  if (tot > 0) for (let i = 0; i < 7; i++) out[i] /= tot;
  return out;
}

const toLin = c => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

// sRGB 0..1 -> OKLab
export function oklab(rgbF) {
  const r = toLin(rgbF[0]), g = toLin(rgbF[1]), b = toLin(rgbF[2]);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
  ];
}
export const oklabHex = hex => { const c = hexToRgb(hex); return oklab([c[0] / 255, c[1] / 255, c[2] / 255]); };

export function oklch(lab) {
  const C = Math.hypot(lab[1], lab[2]);
  let h = Math.atan2(lab[2], lab[1]) * 180 / Math.PI;
  if (h < 0) h += 360;
  return [lab[0], C, h];
}

export function deltaE(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Parecido en % (ΔE OKLab 0.01 ≈ apenas perceptible)
export function matchPercent(dE) {
  return Math.max(0, Math.min(100, Math.round(100 - dE * 400)));
}

// HSV <-> RGB para el selector
export function hsvToRgb(h, s, v) {
  const f = n => { const k = (n + h / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); };
  return [f(5) * 255, f(3) * 255, f(1) * 255];
}
export function rgbToHsv(rgb) {
  const r = rgb[0] / 255, g = rgb[1] / 255, b = rgb[2] / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60; if (h < 0) h += 360;
  }
  return [h, max ? d / max : 0, max];
}

// Nombre aproximado de la familia de color (para textos)
export function familyName(lch) {
  const [L, C, h] = lch;
  if (C < 0.03) return L > 0.85 ? 'blanco' : L < 0.3 ? 'negro' : 'gris';
  if (h < 20 || h >= 345) return 'magenta';
  if (h < 40) return 'rojo';
  if (h < 70) return 'naranja';
  if (h < 115) return 'amarillo';
  if (h < 160) return 'verde';
  if (h < 220) return 'turquesa';
  if (h < 285) return 'azul';
  return 'violeta';
}
