/* The opening's last beat: a slight red glow comes over the whole screen, then it burns away in large patches,
   with glowing edges, everywhere at once. In the same patches the hero's photo turns from the two hands into the
   firefighter; the words above it glide into place on their own.
   Two WebGL layers share one pattern: the photo (inside .hero-bg, under the words) and the glow (over everything). */

const VS = `attribute vec2 p; varying vec2 vUv; void main() { vUv = p * 0.5 + 0.5; gl_Position = vec4(p, 0.0, 1.0); }`;

const FS = `precision highp float;
varying vec2 vUv;
uniform sampler2D uFrom;
uniform sampler2D uTo;
uniform float uT;
uniform float uToOn;
uniform float uLayer;
uniform vec2 uOrigin;
uniform vec2 uSize;
uniform float uViewH;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
}
// large soft patches with a little ragged detail on their edges
float patches(vec2 p) { return noise(p * 1.15) * 0.62 + noise(p * 2.8 + 7.3) * 0.26 + noise(p * 7.0 + 1.7) * 0.12; }
float ease(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
void main() {
  // the same point on screen gets the same pattern in both layers
  vec2 px = vec2(uOrigin.x + vUv.x * uSize.x, uOrigin.y + (1.0 - vUv.y) * uSize.y);
  vec2 q = vec2(px.x, uViewH - px.y) / uViewH;
  float t = uT;
  float glow = ease(t / 0.45);
  float k = ease((t - 0.5) / 2.0);
  float n = patches(q + 3.1);
  float th = mix(0.1, 0.9, k);
  float m = 1.0 - smoothstep(th - 0.06, th, n);
  float edge = exp(-abs(n - th) * 32.0) * step(0.001, k) * step(k, 0.999);
  vec4 col;
  if (uLayer < 0.5) {
    vec4 a = texture2D(uFrom, vUv);
    vec4 b = texture2D(uTo, vUv) * uToOn;
    col = mix(a, b, m);
    col.rgb += vec3(1.0, 0.42, 0.12) * edge * 0.6 * max(col.a, 0.4);
    col.a = max(col.a, edge * 0.3);
  } else {
    vec2 c = vUv - 0.5;
    float a = 0.2 * glow * (0.8 + 0.8 * dot(c, c)) * (1.0 - m);
    col = vec4(vec3(0.85, 0.05, 0.06) * a, a);
    col.rgb += vec3(1.0, 0.45, 0.14) * edge * 0.55 * glow;
  }
  gl_FragColor = col * (1.0 - ease((t - 2.55) / 0.3));
}`;

const TURN_AT = 450; // the page starts to arrive under the glow
const END = 2900;

/** A photo drawn the way the stylesheet shows it: its box, object-fit cover at its object-position, filter, mask, opacity. */
function snap(img: HTMLImageElement, box: DOMRect, w: number, h: number, opacity: number): HTMLCanvasElement {
  const cs = getComputedStyle(img);
  const r = img.getBoundingClientRect();
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const x = c.getContext('2d')!;
  const sx = w / box.width;
  const sy = h / box.height;
  const L = (r.left - box.left) * sx;
  const T = (r.top - box.top) * sy;
  const RW = r.width * sx;
  const RH = r.height * sy;
  const k = Math.max(RW / img.naturalWidth, RH / img.naturalHeight);
  const dw = img.naturalWidth * k;
  const dh = img.naturalHeight * k;
  const pos = cs.objectPosition.split(' ').map((v) => (v.endsWith('%') ? parseFloat(v) / 100 : 0.5));
  x.save();
  x.beginPath();
  x.rect(L, T, RW, RH);
  x.clip();
  if (cs.filter && cs.filter !== 'none') x.filter = cs.filter;
  x.globalAlpha = opacity;
  x.drawImage(img, L + (RW - dw) * (pos[0] ?? 0.5), T + (RH - dh) * (pos[1] ?? 0.5), dw, dh);
  x.restore();
  const mask = cs.maskImage || (cs as CSSStyleDeclaration & { webkitMaskImage?: string }).webkitMaskImage || '';
  if (mask && mask !== 'none') {
    x.globalCompositeOperation = 'destination-in';
    let g: CanvasGradient;
    if (/180deg|to bottom/.test(mask)) {
      // phones: solid to 55% of the photo's height, then fading out
      g = x.createLinearGradient(0, T, 0, T + RH);
      g.addColorStop(0, '#000');
      g.addColorStop(0.55, '#000');
      g.addColorStop(1, 'rgba(0,0,0,0)');
    } else {
      // desktops: clear at the photo's left edge, solid from 38% across
      g = x.createLinearGradient(L, 0, L + RW, 0);
      g.addColorStop(0, 'rgba(0,0,0,0)');
      g.addColorStop(0.38, '#000');
      g.addColorStop(1, '#000');
    }
    x.fillStyle = g;
    x.fillRect(0, 0, w, h);
  }
  return c;
}

interface Layer {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  set(t: number, toOn: number): void;
  texture(unit: number, source: TexImageSource | null): WebGLTexture | null;
}

function layer(cssBox: DOMRect, kind: 0 | 1): Layer | null {
  const canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  const gl = canvas.getContext('webgl', { premultipliedAlpha: true, alpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) return null;
  const shader = (type: number, src: string) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s) ?? 'shader');
    return s;
  };
  const prog = gl.createProgram()!;
  try {
    gl.attachShader(prog, shader(gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, FS));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  } catch (e) {
    console.error(e);
    return null;
  }
  gl.useProgram(prog);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const loc = gl.getAttribLocation(prog, 'p');
  gl.enableVertexAttribArray(loc);
  gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
  const u = (n: string) => gl.getUniformLocation(prog, n);
  const dpr = Math.min(devicePixelRatio || 1, 1.25);
  let w = Math.max(2, Math.round(cssBox.width * dpr));
  let h = Math.max(2, Math.round(cssBox.height * dpr));
  const fit = Math.min(1, Math.sqrt(2_400_000 / (w * h)));
  w = Math.round(w * fit);
  h = Math.round(h * fit);
  canvas.width = w;
  canvas.height = h;
  gl.viewport(0, 0, w, h);
  gl.uniform1f(u('uLayer'), kind);
  gl.uniform2f(u('uOrigin'), cssBox.left, cssBox.top);
  gl.uniform2f(u('uSize'), cssBox.width, cssBox.height);
  gl.uniform1f(u('uViewH'), innerHeight);
  gl.uniform1i(u('uFrom'), 0);
  gl.uniform1i(u('uTo'), 1);
  const uT = u('uT');
  const uToOn = u('uToOn');
  return {
    canvas,
    gl,
    set(t, toOn) {
      gl.uniform1f(uT, t);
      gl.uniform1f(uToOn, toOn);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    texture(unit, source) {
      const tex = gl.createTexture();
      gl.activeTexture(gl.TEXTURE0 + unit);
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      if (source) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
      else gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
      return tex;
    },
  };
}

export interface Finale {
  stop(): void;
  renderAt(ms: number): void;
}

export function finale(bg: HTMLElement, from: HTMLImageElement, to: HTMLImageElement, onTurn: () => void, onDone: () => void): Finale | null {
  if (!from.complete || !from.naturalWidth) return null;
  const box = bg.getBoundingClientRect();
  const photo = layer(box, 0);
  const veil = layer(new DOMRect(0, 0, innerWidth, innerHeight), 1);
  if (!photo || !veil) return null;
  photo.canvas.className = 'swap';
  veil.canvas.className = 'veil';
  const pw = photo.canvas.width;
  const ph = photo.canvas.height;
  // the two hands exactly as they are on screen now; the canvas takes their place
  photo.texture(0, snap(from, box, pw, ph, parseFloat(getComputedStyle(from).opacity) || 0.94));
  const toTex = photo.texture(1, null);
  let toOn = 0;
  bg.append(photo.canvas);
  document.body.append(veil.canvas);
  from.style.visibility = 'hidden';

  let turned = false;
  let over = false;
  let raf = 0;
  const t0 = performance.now();
  const turn = () => {
    if (turned) return;
    turned = true;
    onTurn();
    // the page's photo, drawn as the page now shows it; underneath, both photos wait out of sight
    if (to.complete && to.naturalWidth) {
      void to.offsetWidth;
      const g = photo.gl;
      g.activeTexture(g.TEXTURE1);
      g.bindTexture(g.TEXTURE_2D, toTex);
      g.pixelStorei(g.UNPACK_FLIP_Y_WEBGL, true);
      g.pixelStorei(g.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
      g.texImage2D(g.TEXTURE_2D, 0, g.RGBA, g.RGBA, g.UNSIGNED_BYTE, snap(to, box, pw, ph, 0.9));
      toOn = 1;
    }
    to.style.visibility = 'hidden';
  };
  const draw = (ms: number) => {
    if (ms >= TURN_AT) turn();
    photo.set(ms / 1000, toOn);
    veil.set(ms / 1000, toOn);
  };
  const finish = () => {
    if (over) return;
    over = true;
    cancelAnimationFrame(raf);
    turn();
    from.style.visibility = '';
    to.style.visibility = '';
    for (const l of [photo, veil]) {
      l.canvas.remove();
      l.gl.getExtension('WEBGL_lose_context')?.loseContext();
    }
    onDone();
  };
  const frame = (now: number) => {
    const ms = now - t0;
    draw(ms);
    if (ms >= END) return finish();
    // the page's photo comes back under the layer just before it bows out
    if (ms >= END - 380) to.style.visibility = '';
    raf = requestAnimationFrame(frame);
  };
  draw(0);
  raf = requestAnimationFrame(frame);
  return {
    stop: finish,
    renderAt: (ms: number) => {
      cancelAnimationFrame(raf);
      draw(ms);
    },
  };
}
