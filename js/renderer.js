import { makeBlob } from './sim.js';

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
uniform float uK;   // celdas por px respecto a la referencia: mantiene sombras y grano del mismo tamaño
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
  vec2 cellP = uv * uSim / uK;
  // micro textura de la película de pintura
  float cov = 1.0 - exp(-h * 95.0);
  vec2 micro = (vec2(vnoise(cellP * 2.3) - 0.5, vnoise(cellP * 2.3 + 17.0) - 0.5) * 0.045
             + vec2(vnoise(cellP * 7.0) - 0.5, vnoise(cellP * 7.0 + 31.0) - 0.5) * 0.02) * cov;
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
  vec2 ax = tx * 3.0 * uK;
  float hb = 0.25 * (Hl(uv + ax) + Hl(uv + ax*vec2(-1.0, 1.0)) + Hl(uv + ax*vec2(1.0, -1.0)) + Hl(uv - ax));
  float ao = 1.0 - clamp((hb - h) * uBump / uK * 0.13, 0.0, 0.42);

  // sombra proyectada hacia abajo-derecha
  vec2 ld = normalize(L.xy);
  float tanE = L.z / length(L.xy);
  float sh = 0.0;
  for (int k = 1; k <= 6; k++){
    float d = float(k) * 1.9 * uK;
    float hs = Hl(uv + ld * tx * d);
    sh = max(sh, smoothstep(0.0, 3.0 * uK, (hs - h) * uBump - d * tanE));
  }

  // pintura
  vec3 alb = toLin(col) * (0.985 + 0.03 * vnoise(cellP * 3.1));
  float ndl = max(dot(n, L), 0.0);
  float ndl2 = max(dot(n, L2), 0.0);
  vec3 lit = alb * (0.30 + 0.86 * ndl * (1.0 - sh * 0.55) + 0.10 * ndl2) * ao;
  vec3 Hh = normalize(L + V);
  float nh = max(dot(n, Hh), 0.0);
  // acabado satinado del acrílico: brillo suave y amplio, no "mojado" como salsa
  float spec = pow(nh, 30.0) * 0.12 + pow(nh, 8.0) * 0.035;
  // reflejo de una ventana: es lo que hace que la pintura fresca se lea como pintura
  vec3 Rf = reflect(-V, n);
  vec2 wq = mat2(0.76, 0.65, -0.65, 0.76) * (Rf.xy - vec2(-0.50, -0.60));
  float win = smoothstep(0.25, 0.13, abs(wq.x)) * smoothstep(0.17, 0.08, abs(wq.y));
  spec += win * 0.16;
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

  float a = smoothstep(0.012, 0.060, h); // umbral alto: el contorno sale liso y no en escalones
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
    for (const n of ['uTex', 'uSim', 'uRes', 'uBg', 'uBump', 'uBgOn', 'uCanvas', 'uDpr', 'uK']) this.u[n] = gl.getUniformLocation(prog, n);
    this.canvasTex = 0;
    this.dpr = 1;
    this.k = 1;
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
    gl.uniform1f(this.u.uK, this.k);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}

// Dibuja pintura fuera del lienzo con el mismo render: los botes de la paleta
// y la pincelada que se compara contra el color objetivo.
export class SwatchMaker {
  constructor() {
    this.canvas = document.createElement('canvas');
    this.r = new PaintRenderer(this.canvas, { preserve: true, alpha: true });
    this.r.bgOn = 0;
  }

  render(data, W, H, pxW, pxH, bump, k) {
    const r = this.r;
    if (r.W !== W || r.H !== H) r.setSimSize(W, H);
    r.bump = bump; r.k = k;
    r.upload(data, 0, H);
    if (this.canvas.width !== pxW || this.canvas.height !== pxH) { this.canvas.width = pxW; this.canvas.height = pxH; }
    r.draw();
  }

  // Bote de la paleta: una gota recién servida (cada color con su propia forma).
  make(rgbF, seed, px = 160) {
    let s = 7919 * (seed + 3); const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let i = 0; i < 5; i++) rnd();
    const blob = makeBlob(38, rnd), N = blob.n;
    const data = new Float32Array(N * N * 4);
    for (let i = 0; i < N * N; i++) {
      const hh = blob.data[i], o = i * 4;
      data[o] = rgbF[0] * hh; data[o + 1] = rgbF[1] * hh; data[o + 2] = rgbF[2] * hh; data[o + 3] = hh;
    }
    this.render(data, N, N, px, px, 15, 1.5);
    return this.canvas.toDataURL('image/png');
  }
}

// Pincelada horizontal: cerdas con carga desigual, crestas en las orillas, pintura
// amontonada delante del pincel y final seco donde se acaba la carga.
export class BrushStroke {
  constructor(maker, rgbF, cssW, cssH) {
    this.maker = maker; this.rgb = rgbF; this.cssW = cssW; this.cssH = cssH;
    const s = Math.min(1, 360 / cssW), W = this.W = Math.round(cssW * s), H = this.H = Math.round(cssH * s);
    this.data = new Float32Array(W * H * 4);
    this.field = new Float32Array(W * H);
    this.lag = new Float32Array(W * H);
    const noise = n => { const a = Array.from({ length: n + 2 }, Math.random); return v => { const p = Math.min(n, Math.max(0, v * n)), i = Math.floor(p), f = p - i, t = f * f * (3 - 2 * f); return a[i] + (a[i + 1] - a[i]) * t; }; };
    const coarse = noise(9), fine = noise(46), dry = noise(60), start = noise(16), end = noise(22), wob = noise(5), wid = noise(7);
    const hw = H * 0.29;
    for (let x = 0; x < W; x++) {
      const u = x / W, cy = this.centerY(u) * H, w = hw * (0.95 + 0.1 * wid(u));
      const load = 1 - Math.max(0, (u - 0.55) / 0.45); // se va acabando la pintura
      for (let y = 0; y < H; y++) {
        const v = (y - cy) / w, av = Math.abs(v), i = y * W + x;
        this.lag[i] = v * v * W * 0.022 + fine((v + 1) / 2) * W * 0.012;
        if (av >= 1) continue;
        const q = (v + 1) / 2;
        const x0 = W * (0.045 + 0.035 * start(q) + 0.03 * v * v), x1 = W * (0.955 - 0.10 * end(q) - 0.035 * v * v);
        if (x < x0 || x > x1) continue;
        let hh = 0.30 * Math.pow(1 - av ** 7, 0.6) * (0.42 + 0.34 * coarse(q) + 0.42 * fine(q)) * (0.9 + 0.2 * wob(u));
        hh += 0.13 * Math.exp(-(((av - 0.88) / 0.07) ** 2)) * load;
        hh *= Math.min(1, (x - x0) / 3) * Math.min(1, (x1 - x) / 3);
        const gap = dry((q + 0.002 * Math.sin(u * 30)) % 1); // cerdas sin pintura al final
        if (load < 1) hh *= Math.min(1, Math.max(0, (load + 0.42 - gap * 0.95) * 5));
        this.field[i] = hh;
      }
    }
  }

  centerY(u) { return 0.60 - 0.035 * Math.sin(u * Math.PI * 1.1 + 0.2); }

  // t = avance del pincel 0..1; pinta en el canvas 2D recibido
  draw(ctx, t) {
    const { W, H, data, field, lag, rgb } = this, X = t * W, done = t >= 1;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x, o = i * 4, back = X - lag[i] - x;
      let hh = done || back > 0 ? field[i] : 0;
      if (hh > 0 && !done) hh += 0.22 * Math.exp(-back / 4); // rollo delante del pincel
      data[o] = rgb[0] * hh; data[o + 1] = rgb[1] * hh; data[o + 2] = rgb[2] * hh; data[o + 3] = hh;
    }
    const c = ctx.canvas;
    this.maker.render(data, W, H, c.width, c.height, 11, 1.3);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(this.maker.canvas, 0, 0);
  }
}
