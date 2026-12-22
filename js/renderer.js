import { makeCoil } from './sim.js';

// Render WebGL2 de la pintura: relieve (normales a partir del espesor),
// brillo de acrílico húmedo, oclusión en los surcos y sombra sobre la paleta.

const VS = `#version 300 es
in vec2 aPos;
out vec2 vUv;
void main(){
  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);
  gl_Position = vec4(aPos, 0.0, 1.0);
}`;

const FS = `#version 300 es
precision highp float;
uniform sampler2D uTex;
uniform vec2 uSim;
uniform vec2 uRes;
uniform vec3 uBg;
uniform float uBump;
uniform float uBgOn;
uniform float uCanvas;
uniform float uDpr;
in vec2 vUv;
out vec4 outColor;

// B-spline cúbico con 4 lecturas bilineales: relieve suave sin escalones
vec4 cubic(vec2 uv){
  vec2 st = uv * uSim - 0.5;
  vec2 i = floor(st);
  vec2 f = st - i;
  vec2 f2 = f * f, f3 = f2 * f;
  vec2 w0 = (1.0/6.0) * (-f3 + 3.0*f2 - 3.0*f + 1.0);
  vec2 w1 = (1.0/6.0) * (3.0*f3 - 6.0*f2 + 4.0);
  vec2 w2 = (1.0/6.0) * (-3.0*f3 + 3.0*f2 + 3.0*f + 1.0);
  vec2 w3 = (1.0/6.0) * f3;
  vec2 g0 = w0 + w1, g1 = w2 + w3;
  vec2 h0 = (i - 1.0 + w1 / g0 + 0.5) / uSim;
  vec2 h1 = (i + 1.0 + w3 / g1 + 0.5) / uSim;
  return g0.y * (g0.x * texture(uTex, vec2(h0.x, h0.y)) + g1.x * texture(uTex, vec2(h1.x, h0.y)))
       + g1.y * (g0.x * texture(uTex, vec2(h0.x, h1.y)) + g1.x * texture(uTex, vec2(h1.x, h1.y)));
}
float Hc(vec2 uv){ return cubic(uv).a; }
float Hl(vec2 uv){ return texture(uTex, uv).a; }

float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float vnoise(vec2 p){
  vec2 i = floor(p), f = fract(p); f = f*f*(3.0-2.0*f);
  return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y);
}
vec3 toLin(vec3 c){ return pow(max(c, 0.0), vec3(2.2)); }
vec3 toSrgb(vec3 c){ return pow(max(c, 0.0), vec3(1.0/2.2)); }

// Tela de algodón imprimada: trama tafetán (un hilo arriba, uno abajo) + grano del gesso.
float weave(vec2 p){
  vec2 q = p / 3.0;                         // ~3 px CSS por hilo
  q.x += 0.18 * sin(q.y * 0.37) + 0.1 * vnoise(q * 0.21);  // hilos no perfectamente rectos
  q.y += 0.18 * sin(q.x * 0.29) + 0.1 * vnoise(q.yx * 0.23);
  vec2 c = floor(q), f = fract(q);
  float thickX = 0.75 + 0.5 * hash(vec2(c.y, 3.7));  // grosor irregular por hilo
  float thickY = 0.75 + 0.5 * hash(vec2(c.x, 9.1));
  float weft = sin(3.14159 * f.y) * thickX;            // hilo horizontal
  float warp = sin(3.14159 * f.x) * thickY;            // hilo vertical
  float over = mod(c.x + c.y, 2.0);
  float th = over > 0.5 ? weft * (0.55 + 0.45 * sin(3.14159 * f.x)) : warp * (0.55 + 0.45 * sin(3.14159 * f.y));
  return th * 0.55 + vnoise(p * 0.9) * 0.22 + vnoise(p * 2.7) * 0.1;
}

void main(){
  vec2 uv = vUv;
  vec2 tx = 1.0 / uSim;
  vec4 c = cubic(uv);
  float h = max(c.a, 0.0);
  vec3 col = c.rgb / max(c.a, 1e-4);

  // pendiente (en unidades de celda) -> normal
  float e = 0.7;
  float hx = (Hc(uv + vec2(tx.x*e, 0.0)) - Hc(uv - vec2(tx.x*e, 0.0))) / (2.0*e);
  float hy = (Hc(uv + vec2(0.0, tx.y*e)) - Hc(uv - vec2(0.0, tx.y*e))) / (2.0*e);
  vec2 cellP = uv * uSim;
  // micro textura de la película de pintura
  float cov = 1.0 - exp(-h * 95.0);
  vec2 micro = (vec2(vnoise(cellP * 2.3) - 0.5, vnoise(cellP * 2.3 + 17.0) - 0.5) * 0.12
             + vec2(vnoise(cellP * 7.0) - 0.5, vnoise(cellP * 7.0 + 31.0) - 0.5) * 0.07) * cov;
  // relieve de la tela (en px CSS de pantalla)
  vec2 nc = vec2(0.0);
  if (uCanvas > 0.5) {
    vec2 p = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) / uDpr;
    float w0 = weave(p);
    nc = vec2(weave(p + vec2(0.5, 0.0)) - w0, weave(p + vec2(0.0, 0.5)) - w0) * 1.1;
  }
  // la pintura delgada deja ver la trama; la gruesa la cubre
  float showWeave = exp(-h * 22.0);
  vec3 n = normalize(vec3(-hx * uBump + micro.x - nc.x * showWeave, -hy * uBump + micro.y - nc.y * showWeave, 1.0));

  vec3 L = normalize(vec3(-0.45, -0.58, 0.72));
  vec3 L2 = normalize(vec3(0.7, 0.3, 0.65));
  vec3 V = vec3(0.0, 0.0, 1.0);

  // oclusión: lo que está más bajo que su entorno recibe menos luz
  float hb = 0.25 * (Hl(uv + tx*vec2(3.0, 3.0)) + Hl(uv + tx*vec2(-3.0, 3.0)) + Hl(uv + tx*vec2(3.0, -3.0)) + Hl(uv + tx*vec2(-3.0, -3.0)));
  float ao = 1.0 - clamp((hb - h) * uBump * 0.11, 0.0, 0.32);

  // sombra proyectada hacia abajo-derecha
  vec2 ld = normalize(L.xy);
  float tanE = L.z / length(L.xy);
  float sh = 0.0;
  for (int k = 1; k <= 6; k++){
    float d = float(k) * 1.7;
    float hs = Hl(uv + ld * tx * d);
    sh = max(sh, smoothstep(0.0, 3.0, (hs - h) * uBump - d * tanE));
  }

  // pintura
  vec3 alb = toLin(col) * (0.975 + 0.05 * vnoise(cellP * 3.1));
  float ndl = max(dot(n, L), 0.0);
  float ndl2 = max(dot(n, L2), 0.0);
  vec3 lit = alb * (0.30 + 0.86 * ndl * (1.0 - sh * 0.55) + 0.10 * ndl2) * ao;
  vec3 Hh = normalize(L + V);
  float nh = max(dot(n, Hh), 0.0);
  // acabado satinado del acrílico: brillo suave y amplio, no "mojado" como salsa
  float spec = pow(nh, 34.0) * 0.16 + pow(nh, 9.0) * 0.035;
  float fres = pow(1.0 - max(n.z, 0.0), 3.0);
  vec2 nd = n.xy / max(length(n.xy), 1e-4);
  float rim = fres * max(dot(nd, ld), 0.0) * 0.12;
  spec = (spec + rim) * (1.0 - sh * 0.8) * smoothstep(0.02, 0.12, h);
  vec3 paint = lit + vec3(spec);

  // fondo: tela imprimada (lienzo) o paleta lisa (muestras)
  vec3 bg = toLin(uBg) * (0.988 + 0.024 * vnoise(gl_FragCoord.xy * 0.45));
  if (uCanvas > 0.5) {
    vec3 ncN = normalize(vec3(-nc, 1.0));
    float cl = max(dot(ncN, L), 0.0) / L.z;     // 1.0 en plano
    bg *= 0.84 + 0.17 * cl;
  }
  bg *= 1.0 - sh * 0.32;

  float a = cov * smoothstep(0.004, 0.016, h);
  if (uBgOn > 0.5) {
    outColor = vec4(toSrgb(mix(bg, paint, a)), 1.0);
  } else {
    // fondo transparente (botes de la paleta sobre vidrio): solo pintura + su sombra
    float sa = (1.0 - a) * sh * 0.35;
    float alpha = a + sa;
    vec3 c = alpha > 0.0 ? (toSrgb(paint) * a) / alpha : vec3(0.0);
    outColor = vec4(c, alpha);
  }
}`;

export class PaintRenderer {
  constructor(canvas, { preserve = false, alpha = false } = {}) {
    this.canvas = canvas;
    const gl = canvas.getContext('webgl2', { antialias: false, alpha, premultipliedAlpha: false, preserveDrawingBuffer: preserve });
    if (!gl) throw new Error('webgl2');
    this.gl = gl;
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, FS]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog));
    this.prog = prog;
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    this.u = {};
    for (const n of ['uTex', 'uSim', 'uRes', 'uBg', 'uBump', 'uBgOn', 'uCanvas', 'uDpr']) this.u[n] = gl.getUniformLocation(prog, n);
    this.canvasTex = 0;
    this.dpr = 1;
    this.tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    this.bg = [0.91, 0.906, 0.89];
    this.bump = 7.0;
    this.bgOn = 1;
    this.W = 0; this.H = 0;
  }

  setSimSize(W, H) {
    const gl = this.gl;
    this.W = W; this.H = H;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, W, H, 0, gl.RGBA, gl.FLOAT, null);
  }

  upload(data, y0 = 0, y1 = this.H) {
    const gl = this.gl, W = this.W;
    if (y1 <= y0) return;
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y0, W, y1 - y0, gl.RGBA, gl.FLOAT, data.subarray(y0 * W * 4, y1 * W * 4));
  }

  resizeCanvas(cssW, cssH, dpr) {
    this.dpr = dpr;
    const w = Math.max(1, Math.round(cssW * dpr)), h = Math.max(1, Math.round(cssH * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) { this.canvas.width = w; this.canvas.height = h; }
  }

  draw() {
    const gl = this.gl;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.useProgram(this.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.tex);
    gl.uniform1i(this.u.uTex, 0);
    gl.uniform2f(this.u.uSim, this.W, this.H);
    gl.uniform2f(this.u.uRes, this.canvas.width, this.canvas.height);
    gl.uniform3f(this.u.uBg, this.bg[0], this.bg[1], this.bg[2]);
    gl.uniform1f(this.u.uBump, this.bump);
    gl.uniform1f(this.u.uBgOn, this.bgOn);
    gl.uniform1f(this.u.uCanvas, this.canvasTex);
    gl.uniform1f(this.u.uDpr, this.dpr);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

// Genera imágenes de muestras de pintura (cuadrito del objetivo y botes de la paleta)
// con el mismo render, para que se vean como pintura real.
export class SwatchMaker {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.r = new PaintRenderer(this.canvas, { preserve: true, alpha: true });
  }

  // Bote de la paleta: cordón de pintura enrollado, color puro.
  make(rgbF, tintF, px = 160, bg = [0.91, 0.906, 0.89]) {
    const N = 64;
    const data = new Float32Array(N * N * 4);
    let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const coil = makeCoil(N * 0.5, N * 0.5, N * 0.42, rnd);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const hh = coil.at(x, y);
      const col = rgbF;
      const i = (y * N + x) * 4;
      data[i] = col[0] * hh; data[i + 1] = col[1] * hh; data[i + 2] = col[2] * hh; data[i + 3] = hh;
    }
    const r = this.r;
    r.bg = bg;
    r.bgOn = 0;
    r.bump = 5;
    r.setSimSize(N, N);
    r.upload(data, 0, N);
    this.canvas.width = px; this.canvas.height = px;
    r.draw();
    return this.canvas.toDataURL('image/png');
  }
}
