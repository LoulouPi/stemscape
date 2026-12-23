// SPDX-License-Identifier: GPL-3.0-or-later
// Tiny WebGL2 renderer: batched quads and lines in pixel space (origin top-left),
// an HDR scene with a separate glow target, dual-filter bloom and a final grade.
import { t } from "./i18n.js";

const VS = `#version 300 es
in vec2 a_pos; in vec2 a_uv; in vec4 a_col; in float a_glow;
uniform vec2 u_size; uniform mat3 u_xf;
out vec2 v_uv; out vec4 v_col; out float v_glow;
void main() {
  vec3 p = u_xf * vec3(a_pos, 1.0);
  v_uv = a_uv; v_col = a_col; v_glow = a_glow;
  gl_Position = vec4(p.x / u_size.x * 2.0 - 1.0, 1.0 - p.y / u_size.y * 2.0, 0.0, 1.0);
}`;
// 抖线（人物块的 boil）：u_boil = [挪几个贴图像素（0 关）, 一块噪声多大（贴图像素）, 第几张, 0]；u_still：不抖的两块（眼睛），
// [中心, 半宽半高]，贴图坐标。关着时取样的位置不变，画出来跟没有它一样
const FS = `#version 300 es
precision highp float;
in vec2 v_uv; in vec4 v_col; in float v_glow;
uniform sampler2D u_tex;
uniform float u_mask;   // 1: a one-channel white mask (Renderer.mask); that byte is the alpha
uniform vec4 u_boil;
uniform vec4 u_still[2];
layout(location = 0) out vec4 o_scene;
layout(location = 1) out vec4 o_glow;
float h2(vec2 p) { p = fract(p * vec2(0.1031, 0.1030)); p += dot(p, p.yx + 33.33); return fract((p.x + p.y) * p.x); }
float vn(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(h2(i), h2(i + vec2(1, 0)), f.x), mix(h2(i + vec2(0, 1)), h2(i + vec2(1, 1)), f.x), f.y) * 2.0 - 1.0;
}
void main() {
  vec2 uv = v_uv;
  if (u_boil.x > 0.0) {
    vec2 size = vec2(textureSize(u_tex, 0)), q = uv * size / u_boil.y;
    float k = u_boil.x;
    for (int i = 0; i < 2; i++) if (u_still[i].z > 0.0) k *= smoothstep(0.8, 1.25, length((uv - u_still[i].xy) / u_still[i].zw));
    float s = u_boil.z * 37.0;
    uv += vec2(vn(q + s) + 0.5 * vn(q * 2.7 + s + 5.0), vn(q + s + 71.0) + 0.5 * vn(q * 2.7 + s + 90.0)) * k / size;
  }
  vec4 c = texture(u_tex, uv);
  if (u_mask > 0.5) c = vec4(c.r);
  c *= v_col;
  if (any(isnan(c)) || any(isinf(c))) c = vec4(0.0);
  o_scene = c;
  o_glow = vec4(c.rgb * v_glow, c.a);
}`;
const FULL_VS = `#version 300 es
out vec2 v_uv;
void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); v_uv = p; gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }`;
const DOWN_FS = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_src; uniform vec2 u_half; out vec4 o;
void main() {
  vec4 s = texture(u_src, v_uv) * 4.0;
  s += texture(u_src, v_uv - u_half); s += texture(u_src, v_uv + u_half);
  s += texture(u_src, v_uv + vec2(u_half.x, -u_half.y)); s += texture(u_src, v_uv - vec2(u_half.x, -u_half.y));
  o = s / 8.0;
  if (any(isnan(o)) || any(isinf(o))) o = vec4(0.0);
}`;
const UP_FS = `#version 300 es
precision highp float; in vec2 v_uv; uniform sampler2D u_src; uniform vec2 u_half; uniform float u_gain; out vec4 o;
void main() {
  vec2 h = u_half;
  vec4 s = texture(u_src, v_uv + vec2(-h.x * 2.0, 0.0));
  s += texture(u_src, v_uv + vec2(-h.x, h.y)) * 2.0;
  s += texture(u_src, v_uv + vec2(0.0, h.y * 2.0));
  s += texture(u_src, v_uv + vec2(h.x, h.y)) * 2.0;
  s += texture(u_src, v_uv + vec2(h.x * 2.0, 0.0));
  s += texture(u_src, v_uv + vec2(h.x, -h.y)) * 2.0;
  s += texture(u_src, v_uv + vec2(0.0, -h.y * 2.0));
  s += texture(u_src, v_uv + vec2(-h.x, -h.y)) * 2.0;
  o = s / 12.0 * u_gain;
}`;
const FINAL_FS = `#version 300 es
precision highp float; in vec2 v_uv;
uniform sampler2D u_scene; uniform sampler2D u_bloom;
uniform vec2 u_res; uniform float u_bloomAmt, u_exposure, u_flash, u_chroma, u_vignette, u_grain, u_time, u_glitch, u_glitchSeed, u_knee;
uniform vec3 u_flashCol;
uniform vec4 u_wave[4]; uniform float u_waveW[4];   // shock waves that push the picture: centre (px, y up), radius, push px
out vec4 o;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 grab(vec2 uv) { return texture(u_scene, uv).rgb + texture(u_bloom, uv).rgb * u_bloomAmt; }
// above u_knee colours roll off gently (white-hot tubes keep some shape); 1 leaves every colour as it is
vec3 soft(vec3 c) {
  vec3 k = vec3(u_knee);
  return mix(c, k + 0.25 * (1.0 - exp(-(c - k) / 0.25)), step(k, c));
}
void main() {
  vec2 uv = v_uv;
  vec2 px = uv * u_res, off = vec2(0.0);
  for (int i = 0; i < 4; i++) {
    vec4 w = u_wave[i];
    if (w.w < 0.01) continue;
    vec2 d = px - w.xy; float L = length(d);
    if (L < 1.0) continue;
    float k = (L - w.z) / u_waveW[i];
    off += d / L * w.w * exp(-k * k);
  }
  if (dot(off, off) > 0.0) uv -= off / u_res;
  if (u_glitch > 0.001) {
    float band = floor(uv.y * 28.0 + u_glitchSeed * 5.0);
    float r = hash(vec2(band, u_glitchSeed));
    if (r < u_glitch) uv.x += (hash(vec2(band * 3.1, u_glitchSeed + 1.0)) - 0.5) * 0.14 * u_glitch;
  }
  vec2 d = uv - 0.5;
  vec3 c;
  if (u_chroma > 0.01) {
    vec2 off = d * u_chroma * 2.0 / u_res.x;
    c = vec3(grab(uv + off).r, grab(uv).g, grab(uv - off).b);
  } else c = grab(uv);
  c = soft(max(c * u_exposure, 0.0));
  c = mix(c, u_flashCol, clamp(u_flash, 0.0, 1.0));
  float vig = 1.0 - smoothstep(0.35, 0.95, length(d * vec2(1.0, 0.82)) * 1.25);
  c *= mix(1.0, vig, u_vignette);
  c += (hash(uv * u_res + fract(u_time) * 97.0) - 0.5) * u_grain;
  o = vec4(clamp(c, 0.0, 1.0), 1.0);
}`;

const FLOATS = 9;              // x y u v r g b a glow
const MAX_QUADS = 16000;

function shrunk(src, k) {
  const w = src.videoWidth || src.width, h = src.videoHeight || src.height, cv = document.createElement("canvas");
  cv.width = Math.max(1, Math.floor(w * k)); cv.height = Math.max(1, Math.floor(h * k));
  const q = cv.getContext("2d");
  q.imageSmoothingQuality = "high"; q.drawImage(src, 0, 0, cv.width, cv.height);
  return cv;
}
export class Renderer {
  constructor(canvas, w, h) {
    this.w = w; this.h = h;
    canvas.width = w; canvas.height = h;
    const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, premultipliedAlpha: false, preserveDrawingBuffer: true });
    if (!gl) throw new Error(t("这台电脑的浏览器开不了 WebGL2，画面画不出来。更新显卡驱动，或在 Edge / Chrome 的设置里打开「图形加速」后再试"));
    this.gl = gl;
    this.maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE);   // 贴图一边最多多少像素，超了显卡不收、画出来是空的
    this.hdr = !!gl.getExtension("EXT_color_buffer_float");
    this.main = this.program(VS, FS);
    this.down = this.program(FULL_VS, DOWN_FS);
    this.up = this.program(FULL_VS, UP_FS);
    this.final = this.program(FULL_VS, FINAL_FS);
    this.data = new Float32Array(MAX_QUADS * 4 * FLOATS);
    this.n = 0;
    this.fade = 1;   // 一样效果的不透明度：画它时 scene 设，每个点的颜色乘上（光晕照颜色出，跟着淡）
    this.vbo = gl.createBuffer();
    this.vao = gl.createVertexArray();
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    const loc = (name) => gl.getAttribLocation(this.main.p, name);
    const stride = FLOATS * 4;
    [["a_pos", 2, 0], ["a_uv", 2, 2], ["a_col", 4, 4], ["a_glow", 1, 8]].forEach(([name, size, off]) => {
      const l = loc(name); gl.enableVertexAttribArray(l); gl.vertexAttribPointer(l, size, gl.FLOAT, false, stride, off * 4);
    });
    const idx = new Uint32Array(MAX_QUADS * 6);
    for (let i = 0; i < MAX_QUADS; i++) idx.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6);
    this.ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    gl.bindVertexArray(null);
    this.emptyVao = gl.createVertexArray();

    const fmt = this.hdr ? [gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT] : [gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE];
    this.sceneTex = this.target(w, h, fmt);
    this.glowTex = this.target(w, h, fmt);
    this.sceneFbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.sceneFbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.sceneTex, 0);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT1, gl.TEXTURE_2D, this.glowTex, 0);
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    // 光晕：一层层缩一半、再叠回去。4K 头上多缩一层、从 1080 那么大的那层起算，光散开的范围才跟 1080 一样；1080 是 6 层
    this.levels = [];
    this.lead = Math.max(0, Math.round(Math.log2(h / 1080)));
    let lw = w, lh = h;
    for (let i = 0; i < 6 + this.lead; i++) {
      lw = Math.max(1, Math.round(lw / 2)); lh = Math.max(1, Math.round(lh / 2));
      const tex = this.target(lw, lh, fmt);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      this.levels.push({ tex, fbo, w: lw, h: lh });
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    this.white = this.texture(solidCanvas());
    this.dot = this.texture(dotCanvas(128));
    this.lineTex = this.texture(lineCanvas());
    this.band = this.texture(bandCanvas());       // solid strip with a crisp edge: bands, rings, blocks
    this.spark = this.texture(sparkCanvas(128));
    this.disc = this.texture(discCanvas(256), true);     // solid disc, soft edge: suns, round-ended bars
    this.petal = this.texture(petalCanvas(), true);       // two arcs, brighter at the tip
    this.star = this.texture(starCanvas(0), true);         // solid four-pointed star, soft edge
    this.starInk = this.texture(starCanvas(14), true);     // the same star grown by 14 px: its dark edge
    this.leaf = this.texture(leafCanvas(0), true);         // solid petal 100x148 (draw width = 0.676 x height)
    this.leafInk = this.texture(leafCanvas(9), true);      // the same petal grown by 9 px: its dark edge
    this.later = false; this.bakes = new Set(); this.bakeError = "";   // 蜡笔的贴图交给后台线程烘（crayon.js 的 bake）
    this.boil = null;   // 抖线（人物块设）：{ amp, cell, k, still }，画完马上清掉
    this.ident = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    this.cur = { tex: this.white, blend: "alpha", xf: this.ident };
  }

  program(vs, fs) {
    const gl = this.gl;
    const sh = (type, src) => {
      const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s));
      return s;
    };
    const p = gl.createProgram();
    gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs));
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    const u = {};
    const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) { const info = gl.getActiveUniform(p, i); u[info.name] = gl.getUniformLocation(p, info.name); }
    return { p, u };
  }

  target(w, h, [ifmt, fmt, type]) {
    const gl = this.gl;
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texImage2D(gl.TEXTURE_2D, 0, ifmt, w, h, 0, fmt, type, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  // 后台线程手上的贴图全烘好、补上。
  async baked() { while (this.bakes.size) await Promise.all(this.bakes); }
  // 显卡出没出事：显存装不下（那之后传的贴图是空的）、画布整个丢了。会等显卡把手上的活干完，别每帧问
  trouble() {
    const gl = this.gl;
    if (gl.isContextLost()) return "lost";
    for (let i = 0; i < 16; i++) { const e = gl.getError(); if (e === gl.OUT_OF_MEMORY) return "memory"; if (!e) break; }
    return "";
  }

  // Upload a canvas/image/video as a premultiplied texture. mip=true for images shown smaller than their size.
  // 比显卡收得下的还大的先缩小再传（贴图坐标是几成，画出来位置大小不变）
  texture(src, mip = false, tex = null) {
    const gl = this.gl, big = Math.max(src.videoWidth || src.width || 0, src.videoHeight || src.height || 0);
    if (big > this.maxTexture) src = shrunk(src, this.maxTexture / big);
    const t = tex || gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    this.wrap(mip);
    if (src.width) { t.w = src.width; t.h = src.height; } else if (src.videoWidth) { t.w = src.videoWidth; t.h = src.videoHeight; }
    return t;
  }

  // 白的、只有透明度的贴图（蜡笔那套的描边、填色、浅纹，画的时候染色）：a 是一格格的透明度，0–1 的数组，或者现成的字节。
  // 一个像素只存一个字节，画出来跟四个通道的白图一模一样，占的显存是它的四分之一。a 空着：先占个位置（一个透明的点），烘好了
  // 拿着它（tex）再传一回
  mask(a, w, h, mip = false, tex = null) {
    const gl = this.gl, px = !a ? new Uint8Array(1) : a instanceof Uint8Array ? a : new Uint8Array(a.length);
    if (a && px !== a) for (let i = 0; i < a.length; i++) px[i] = Math.round(a[i] * 255);
    if (a && Math.max(w, h) > this.maxTexture) {   // 显卡收不下的：变回画布，照 texture 那样先缩
      const cv = document.createElement("canvas"), q = cv.getContext("2d");
      cv.width = w; cv.height = h;
      const im = q.createImageData(w, h), p = im.data.fill(255);
      for (let i = 0; i < px.length; i++) p[i * 4 + 3] = px[i];
      q.putImageData(im, 0, 0);
      if (tex) tex.mask = false;
      return this.texture(cv, mip, tex);
    }
    const t = tex || gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, a ? w : 1, a ? h : 1, 0, gl.RED, gl.UNSIGNED_BYTE, px);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    this.wrap(mip);
    return Object.assign(t, { w, h, mask: true });
  }
  wrap(mip) {
    const gl = this.gl;
    if (mip) gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mip ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  // 同一张图好几块都用（一个人物一段一块）：贴图只传一份，用一回记一回，最后一块丢掉它才真删。
  // img：谁的（图换了就是新的一份）；key：同一张图做成的几样，各一份；make：头一回怎么做
  shared(img, key, make) {
    this.pool = this.pool || new Map();
    if (!this.pool.has(img)) this.pool.set(img, new Map());
    const of = this.pool.get(img);
    if (!of.has(key)) { const t = make(); t.shared = { img, key, n: 0 }; of.set(key, t); }
    const t = of.get(key);
    t.shared.n++;
    return t;
  }

  deleteTexture(t) {
    if (t && t.shared) {
      if (--t.shared.n > 0) return;
      const { img, key } = t.shared, of = this.pool.get(img);
      of.delete(key); if (!of.size) this.pool.delete(img);
    }
    if (t) t.gone = true;
    this.gl.deleteTexture(t);
  }

  // Antialias solid shapes: draw the scene into multisampled buffers and resolve them into the scene and glow textures.
  // n = 0 turns it off (the picture is then exactly what it was without this). Needs float renderbuffers; without
  // them, or if the driver refuses the buffers, it stays off.
  setMsaa(n) {
    const gl = this.gl;
    n = this.hdr ? Math.min(n | 0, gl.getParameter(gl.MAX_SAMPLES)) : 0;
    if (n < 2) n = 0;
    if ((this.msaa ? this.msaa.n : 0) === n) return;
    if (this.msaa) { gl.deleteFramebuffer(this.msaa.fbo); this.msaa.rbs.forEach((rb) => gl.deleteRenderbuffer(rb)); this.msaa = null; }
    if (!n) return;
    const fbo = gl.createFramebuffer(), rbs = [];
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    for (let i = 0; i < 2; i++) {
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, n, gl.RGBA16F, this.w, this.h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0 + i, gl.RENDERBUFFER, rb);
      rbs.push(rb);
    }
    gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    if (ok) this.msaa = { fbo, rbs, n };
    else { gl.deleteFramebuffer(fbo); rbs.forEach((rb) => gl.deleteRenderbuffer(rb)); }
  }

  begin(bg = [0, 0, 0]) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.msaa ? this.msaa.fbo : this.sceneFbo);
    gl.viewport(0, 0, this.w, this.h);
    gl.clearBufferfv(gl.COLOR, 0, [bg[0], bg[1], bg[2], 1]);
    gl.clearBufferfv(gl.COLOR, 1, [0, 0, 0, 1]);
    gl.enable(gl.BLEND);
    this.cur = { tex: this.white, blend: "alpha", xf: this.ident };
    this.applyBlend("alpha");
  }

  applyBlend(mode) {
    const gl = this.gl;
    if (mode === "add") gl.blendFunc(gl.ONE, gl.ONE);
    else gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  state(tex, blend, xf) {
    const c = this.cur;
    if (tex !== c.tex || blend !== c.blend || xf !== c.xf) {
      this.flush();
      if (blend !== c.blend) this.applyBlend(blend);
      this.cur = { tex, blend, xf };
    }
    if (this.n >= MAX_QUADS) this.flush();
  }

  setXf(xf) { this.state(this.cur.tex, this.cur.blend, xf || this.ident); }

  // Split the picture in two (for a wipe): after split(), draw the shape of the second part with any quads; then
  // part(0) draws only outside that shape, part(1) only inside it, part(null) everywhere again. The shape is kept in
  // a stencil buffer that is made the first time a frame needs it, so a project with no wipes never has one.
  split() {
    const gl = this.gl, m = this.msaa;
    this.flush();
    this.parted = true;
    if (m ? !m.sten : !this.sten) {
      const rb = gl.createRenderbuffer();
      gl.bindRenderbuffer(gl.RENDERBUFFER, rb);
      if (m) gl.renderbufferStorageMultisample(gl.RENDERBUFFER, m.n, gl.DEPTH24_STENCIL8, this.w, this.h);
      else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH24_STENCIL8, this.w, this.h);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_STENCIL_ATTACHMENT, gl.RENDERBUFFER, rb);
      if (m) { m.sten = rb; m.rbs.push(rb); } else this.sten = rb;
    }
    gl.enable(gl.STENCIL_TEST);
    gl.stencilMask(0xff);
    gl.clearStencil(0);
    gl.clear(gl.STENCIL_BUFFER_BIT);
    gl.colorMask(false, false, false, false);
    gl.stencilFunc(gl.ALWAYS, 1, 0xff);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.REPLACE);
    this.setXf(null);
  }
  part(v) {
    const gl = this.gl;
    this.flush();
    gl.colorMask(true, true, true, true);
    gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
    if (v == null) { gl.disable(gl.STENCIL_TEST); this.parted = false; }
    else { gl.enable(gl.STENCIL_TEST); gl.stencilFunc(gl.EQUAL, v, 0xff); }
  }

  push(x, y, u, v, c, glow) {
    const d = this.data, o = this.n * 4 * FLOATS + this._k * FLOATS;
    d[o] = x; d[o + 1] = y; d[o + 2] = u; d[o + 3] = v;
    const k = this.fade;
    d[o + 4] = c[0] * k; d[o + 5] = c[1] * k; d[o + 6] = c[2] * k; d[o + 7] = c[3] * k; d[o + 8] = glow;
    this._k++;
  }

  // Four corners (clockwise from top-left), per-corner colors allowed.
  quadPts(tex, blend, p, col, glow = 0, uv = [0, 0, 1, 1]) {
    this.state(tex, blend, this.cur.xf);
    const cs = Array.isArray(col[0]) ? col : [col, col, col, col];
    this._k = 0;
    this.push(p[0][0], p[0][1], uv[0], uv[1], cs[0], glow);
    this.push(p[1][0], p[1][1], uv[2], uv[1], cs[1], glow);
    this.push(p[2][0], p[2][1], uv[2], uv[3], cs[2], glow);
    this.push(p[3][0], p[3][1], uv[0], uv[3], cs[3], glow);
    this.n++;
  }

  // Centered rotated quad. col = premultiplied-ish [r,g,b,a]: for "add" alpha is ignored by the blend.
  quad(tex, blend, x, y, w, h, rot, col, glow = 0, uv) {
    const c = Math.cos(rot || 0), s = Math.sin(rot || 0), hw = w / 2, hh = h / 2;
    const pt = (dx, dy) => [x + dx * c - dy * s, y + dx * s + dy * c];
    this.quadPts(tex, blend, [pt(-hw, -hh), pt(hw, -hh), pt(hw, hh), pt(-hw, hh)], col, glow, uv);
  }

  // Polyline as a mitered strip using the soft line texture. alphas: optional per-point multiplier.
  line(pts, width, col, glow = 1, blend = "add", alphas = null, tex = null) {
    const n = pts.length;
    if (n < 2) return;
    const norms = [];
    for (let i = 0; i < n; i++) {
      const a = pts[Math.max(i - 1, 0)], b = pts[Math.min(i + 1, n - 1)];
      let dx = b[0] - a[0], dy = b[1] - a[1];
      const L = Math.hypot(dx, dy) || 1; dx /= L; dy /= L;
      let nx = -dy, ny = dx, m = 1;
      if (i > 0 && i < n - 1) {
        const p0 = pts[i - 1], p1 = pts[i];
        let ex = p1[0] - p0[0], ey = p1[1] - p0[1]; const E = Math.hypot(ex, ey) || 1; ex /= E; ey /= E;
        const dot = nx * -ey + ny * ex;
        m = 1 / Math.max(0.35, dot);
      }
      norms.push([nx * m * width / 2, ny * m * width / 2]);
    }
    for (let i = 0; i < n - 1; i++) {
      const a = pts[i], b = pts[i + 1], na = norms[i], nb = norms[i + 1];
      const ca = alphas ? scale(col, alphas[i]) : col, cb = alphas ? scale(col, alphas[i + 1]) : col;
      this.quadPts(tex || this.lineTex, blend,
        [[a[0] + na[0], a[1] + na[1]], [b[0] + nb[0], b[1] + nb[1]], [b[0] - nb[0], b[1] - nb[1]], [a[0] - na[0], a[1] - na[1]]],
        [ca, cb, cb, ca], glow, [0, 0, 1, 1]);
    }
  }

  flush() {
    if (!this.n) return;
    const gl = this.gl, P = this.main;
    gl.useProgram(P.p);
    gl.uniform2f(P.u.u_size, this.w, this.h);
    gl.uniformMatrix3fv(P.u.u_xf, false, this.cur.xf);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.cur.tex);
    gl.uniform1i(P.u.u_tex, 0);
    gl.uniform1f(P.u.u_mask, this.cur.tex.mask ? 1 : 0);
    const B = this.boil;
    gl.uniform4f(P.u.u_boil, B ? B.amp : 0, B ? B.cell : 1, B ? B.k : 0, 0);
    if (B) { const e = new Float32Array(8); (B.still || []).slice(0, 2).forEach((q, i) => e.set(q, i * 4)); gl.uniform4fv(P.u["u_still[0]"], e); }
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.data, 0, this.n * 4 * FLOATS);
    gl.drawElements(gl.TRIANGLES, this.n * 6, gl.UNSIGNED_INT, 0);
    gl.bindVertexArray(null);
    this.n = 0;
  }

  pass(prog, fbo, w, h, setup) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.viewport(0, 0, w, h);
    gl.useProgram(prog.p);
    setup(prog.u);
    gl.bindVertexArray(this.emptyVao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  end(post) {
    this.flush();
    const gl = this.gl;
    gl.disable(gl.BLEND);
    if (this.msaa) {   // resolve the two multisampled buffers into the scene and glow textures, one at a time
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.msaa.fbo);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.sceneFbo);
      for (let i = 0; i < 2; i++) {
        gl.readBuffer(gl.COLOR_ATTACHMENT0 + i);
        gl.drawBuffers(i ? [gl.NONE, gl.COLOR_ATTACHMENT1] : [gl.COLOR_ATTACHMENT0, gl.NONE]);
        gl.blitFramebuffer(0, 0, this.w, this.h, 0, 0, this.w, this.h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      }
      gl.drawBuffers([gl.COLOR_ATTACHMENT0, gl.COLOR_ATTACHMENT1]);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, null);
    }
    let src = this.glowTex, sw = this.w, sh = this.h;
    for (const L of this.levels) {
      this.pass(this.down, L.fbo, L.w, L.h, (u) => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, src); gl.uniform1i(u.u_src, 0);
        gl.uniform2f(u.u_half, 0.5 / sw, 0.5 / sh);
      });
      src = L.tex; sw = L.w; sh = L.h;
    }
    // 往回叠：最宽的三层乘 post.tail（光晕散多远；项目没写时 scene.js 照画风补上，见 tailDef。霓虹灯 0.5：光留在灯管边上，
    // 不铺满整屏把黑抬灰）
    gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
    for (let i = this.levels.length - 1; i > this.lead; i--) {
      const S = this.levels[i], D = this.levels[i - 1];
      this.pass(this.up, D.fbo, D.w, D.h, (u) => {
        gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, S.tex); gl.uniform1i(u.u_src, 0);
        gl.uniform2f(u.u_half, 0.5 / S.w, 0.5 / S.h);
        gl.uniform1f(u.u_gain, i - this.lead >= 3 ? (post.tail ?? 1) : 1);
      });
    }
    gl.disable(gl.BLEND);
    this.pass(this.final, null, this.w, this.h, (u) => {
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.sceneTex); gl.uniform1i(u.u_scene, 0);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.levels[this.lead].tex); gl.uniform1i(u.u_bloom, 1);
      gl.uniform2f(u.u_res, this.w, this.h);
      gl.uniform1f(u.u_bloomAmt, post.bloom);
      gl.uniform1f(u.u_exposure, post.exposure);
      gl.uniform1f(u.u_flash, post.flash);
      gl.uniform3fv(u.u_flashCol, post.flashCol);
      gl.uniform1f(u.u_chroma, post.chroma * (this.h / 1080));
      gl.uniform1f(u.u_vignette, post.vignette);
      gl.uniform1f(u.u_grain, post.grain);
      gl.uniform1f(u.u_knee, post.knee ?? 0.8);
      gl.uniform1f(u.u_time, post.time);
      gl.uniform1f(u.u_glitch, post.glitch);
      gl.uniform1f(u.u_glitchSeed, post.glitchSeed);
      if (u["u_wave[0]"]) {
        const W = new Float32Array(16), WW = new Float32Array(4).fill(1);
        (post.waves || []).slice().sort((a, b) => b.amp - a.amp).slice(0, 4).forEach((w, i) => { W.set([w.x, this.h - w.y, w.r, w.amp], i * 4); WW[i] = w.w || 60; });
        gl.uniform4fv(u["u_wave[0]"], W); gl.uniform1fv(u["u_waveW[0]"], WW);
      }
    });
    gl.activeTexture(gl.TEXTURE0);
  }

  // One buffer reused for every frame: a fresh 8 MB array per frame piles up during long exports.
  readPixels() {
    const gl = this.gl;
    const buf = this.pixels || (this.pixels = new Uint8Array(this.w * this.h * 4));
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.readPixels(0, 0, this.w, this.h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
    return buf;
  }
}

function scale(c, k) { return [c[0] * k, c[1] * k, c[2] * k, c[3] * k]; }

function solidCanvas() {
  const c = document.createElement("canvas"); c.width = c.height = 4;
  const g = c.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, 4, 4); return c;
}
function dotCanvas(n) {
  const c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d"), im = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (x + 0.5) / n * 2 - 1, dy = (y + 0.5) / n * 2 - 1, r2 = dx * dx + dy * dy;
    const a = Math.max(0, Math.exp(-r2 * 5) - 0.0067) / (1 - 0.0067);
    const o = (y * n + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = Math.round(a * 255);
  }
  g.putImageData(im, 0, 0); return c;
}
// A solid four-pointed star 160x160 (tips 60 px from the middle); grow > 0 strokes it that much wider all round,
// so drawing the grown one first in a dark colour and the plain one on top gives an even dark edge.
function starCanvas(grow) {
  const n = 160, c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d"), R = 60, Ri = R * 0.38;
  g.beginPath();
  for (let k = 0; k < 8; k++) {
    const a = -Math.PI / 2 + (k * Math.PI) / 4, rr = k % 2 ? Ri : R;
    g[k ? "lineTo" : "moveTo"](n / 2 + Math.cos(a) * rr, n / 2 + Math.sin(a) * rr);
  }
  g.closePath(); g.fillStyle = "#fff"; g.fill();
  if (grow > 0) { g.lineJoin = "round"; g.lineWidth = grow * 2; g.strokeStyle = "#fff"; g.stroke(); }
  return c;
}
// A solid petal (the same lens as petalCanvas, tip up) on a 100x148 canvas with room for the grown dark edge.
function leafCanvas(grow) {
  const c = document.createElement("canvas"); c.width = 100; c.height = 148;
  const g = c.getContext("2d");
  g.beginPath(); g.moveTo(50, 14); g.quadraticCurveTo(-22, 74, 50, 134); g.quadraticCurveTo(122, 74, 50, 14); g.closePath();
  g.fillStyle = "#fff"; g.fill();
  if (grow > 0) { g.lineJoin = "round"; g.lineWidth = grow * 2; g.strokeStyle = "#fff"; g.stroke(); }
  return c;
}
function bandCanvas() {
  const w = 4, h = 128, c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"), im = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const e = Math.min(y + 0.5, h - y - 0.5), a = Math.min(1, e / 2.5);
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = Math.round(a * 255); }
  }
  g.putImageData(im, 0, 0); return c;
}
function lineCanvas() {
  const w = 4, h = 64, c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"), im = g.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    const d = Math.abs((y + 0.5) / h * 2 - 1);
    const a = Math.min(1, Math.exp(-d * d * 6) * 1.15);
    for (let x = 0; x < w; x++) { const o = (y * w + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = Math.round(a * 255); }
  }
  g.putImageData(im, 0, 0); return c;
}
function sparkCanvas(n) {
  const c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d"), im = g.createImageData(n, n);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const dx = (x + 0.5) / n * 2 - 1, dy = (y + 0.5) / n * 2 - 1;
    const core = Math.exp(-(dx * dx + dy * dy) * 40);
    const rays = Math.exp(-dx * dx * 900) * Math.exp(-dy * dy * 3) + Math.exp(-dy * dy * 900) * Math.exp(-dx * dx * 3);
    const halo = Math.exp(-(dx * dx + dy * dy) * 6) * 0.25;
    const a = Math.min(1, core + rays * 0.9 + halo);
    const o = (y * n + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = Math.round(a * 255);
  }
  g.putImageData(im, 0, 0); return c;
}
function discCanvas(n) {
  const c = document.createElement("canvas"); c.width = c.height = n;
  const g = c.getContext("2d"), im = g.createImageData(n, n), R = n / 2 - 2;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2);
    const a = Math.max(0, Math.min(1, (R - d) / 1.5 + 0.5));
    const o = (y * n + x) * 4; im.data[o] = im.data[o + 1] = im.data[o + 2] = 255; im.data[o + 3] = Math.round(a * 255);
  }
  g.putImageData(im, 0, 0); return c;
}
// A petal 80x128 (draw it at width = 0.625 x height): a lens of two arcs, tip up, fading toward the base, a faint vein.
function petalCanvas() {
  const c = document.createElement("canvas"); c.width = 80; c.height = 128;
  const g = c.getContext("2d");
  g.beginPath(); g.moveTo(40, 4); g.quadraticCurveTo(-32, 64, 40, 124); g.quadraticCurveTo(112, 64, 40, 4); g.closePath();
  const lg = g.createLinearGradient(0, 4, 0, 124);
  lg.addColorStop(0, "rgba(255,255,255,0.95)"); lg.addColorStop(0.55, "rgba(255,255,255,0.8)"); lg.addColorStop(1, "rgba(255,255,255,0.4)");
  g.fillStyle = lg; g.fill();
  g.beginPath(); g.moveTo(40, 16); g.lineTo(40, 112);
  g.strokeStyle = "rgba(255,255,255,0.45)"; g.lineWidth = 3; g.stroke();
  return c;
}
