/**
 * The look of the 3D plan, in Kiroween colours: a floor with room names set into it and soft
 * shading against the walls, glowing exit signs, ghosts, shader flames, embers and layered smoke.
 */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Compiled } from '@exitus/sim';

export const LOOK = {
  bg: '#07050A',
  wallSide: '#2A2236',
  wallTop: '#6B5A88',
  floorRoom: [46, 38, 60],
  floorCorridor: [32, 26, 43],
  exit: '#B6F36A',
  person: '#E9E3F1',
  waiting: '#8B8199',
  back: '#FFD66B',
  fallen: '#4A4354',
  ghost: '#EEE6FF',
  lost: '#FF8FA3',
};

/** Fragment Mono must be loaded before text is painted into a texture. */
export const fontsReady: Promise<void> =
  typeof document === 'undefined'
    ? Promise.resolve()
    : Promise.race([
        Promise.all([document.fonts.load('500 32px "Fragment Mono"'), document.fonts.load('600 32px "Martian Mono"')]).then(() => undefined),
        new Promise<void>((r) => setTimeout(r, 3000)),
      ]);

/**
 * The floor as one texture: rooms a shade lighter than corridors, a 0.5 m tile grid, darker where
 * floor meets wall, and each room's name set into the floor in wide-spaced capitals.
 */
export function floorTexture(C: Compiled): THREE.CanvasTexture {
  const ppc = Math.max(4, Math.min(12, Math.floor(2400 / Math.max(C.w, C.h)))); // pixels per 0.25 m cell
  const W = C.w * ppc;
  const H = C.h * ppc;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext('2d')!;
  g.fillStyle = LOOK.bg;
  g.fillRect(0, 0, W, H);

  // distance from walls, in cells (capped), for the shading where floor meets wall
  const dist = new Uint8Array(C.size).fill(255);
  const q: number[] = [];
  for (let i = 0; i < C.size; i++) if (C.wall[i]) { dist[i] = 0; q.push(i); }
  for (let k = 0; k < q.length; k++) {
    const c = q[k];
    const d = dist[c];
    if (d >= 6) continue;
    const x = c % C.w;
    for (const n of [x > 0 ? c - 1 : -1, x < C.w - 1 ? c + 1 : -1, c - C.w, c + C.w]) {
      if (n < 0 || n >= C.size || dist[n] <= d + 1) continue;
      dist[n] = d + 1;
      q.push(n);
    }
  }
  const cells = g.createImageData(C.w, C.h);
  for (let i = 0; i < C.size; i++) {
    const r = C.room[i];
    const inside = r >= 0 || C.door[i] >= 0 || C.exit[i] >= 0;
    if (!inside || C.wall[i]) continue;
    const base = r >= 0 && C.rooms[r].isCorridor ? LOOK.floorCorridor : LOOK.floorRoom;
    const ao = 1 - 0.42 * Math.exp(-(dist[i] - 1) / 1.6);
    cells.data.set([base[0] * ao, base[1] * ao, base[2] * ao, 255], i * 4);
  }
  const tmp = document.createElement('canvas');
  tmp.width = C.w;
  tmp.height = C.h;
  tmp.getContext('2d')!.putImageData(cells, 0, 0);
  g.imageSmoothingEnabled = true;
  g.drawImage(tmp, 0, 0, W, H);

  // a faint 0.5 m tile grid
  g.strokeStyle = 'rgba(197, 158, 255, 0.045)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 0; x <= C.w; x += 2) { g.moveTo(x * ppc + 0.5, 0); g.lineTo(x * ppc + 0.5, H); }
  for (let y = 0; y <= C.h; y += 2) { g.moveTo(0, y * ppc + 0.5); g.lineTo(W, y * ppc + 0.5); }
  g.stroke();

  // room names, set into the floor like painted stencils
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  for (const room of C.rooms) {
    if (room.isCorridor || room.cells.length < 60) continue;
    let sx = 0;
    let sy = 0;
    let x0 = Infinity;
    let x1 = -Infinity;
    let y0 = Infinity;
    let y1 = -Infinity;
    for (const c of room.cells) {
      const x = c % C.w;
      const y = (c - x) / C.w;
      sx += x;
      sy += y;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
    const text = room.label.toUpperCase();
    const maxW = (x1 - x0 + 1) * ppc * 0.84;
    let size = Math.min(ppc * 3.2, (y1 - y0 + 1) * ppc * 0.18);
    const setFont = () => {
      g.font = `500 ${size}px "Fragment Mono", ui-monospace, monospace`;
      (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = `${(size * 0.22).toFixed(1)}px`;
    };
    setFont();
    while (g.measureText(text).width > maxW && size > ppc * 0.9) {
      size *= 0.92;
      setFont();
    }
    if (g.measureText(text).width > maxW) continue;
    g.fillStyle = 'rgba(222, 208, 246, 0.42)';
    g.fillText(text, ((sx / room.cells.length) + 0.5) * ppc, ((sy / room.cells.length) + 0.5) * ppc);
  }
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

/** A green EXIT sign, readable from both sides. */
export function exitSignTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 96;
  const g = c.getContext('2d')!;
  g.fillStyle = '#0A1606';
  g.fillRect(0, 0, 256, 96);
  g.strokeStyle = 'rgba(182, 243, 106, 0.55)';
  g.lineWidth = 4;
  g.strokeRect(4, 4, 248, 88);
  g.fillStyle = LOOK.exit;
  g.shadowColor = LOOK.exit;
  g.shadowBlur = 14;
  g.font = '600 54px "Martian Mono", ui-monospace, monospace';
  (g as CanvasRenderingContext2D & { letterSpacing?: string }).letterSpacing = '10px';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText('EXIT', 133, 52);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A ghost: a soft glowing body with a wavering hem and two dark eyes. */
export function ghostTexture(): THREE.CanvasTexture {
  const s = 256;
  const c = document.createElement('canvas');
  c.width = s;
  c.height = s;
  const g = c.getContext('2d')!;
  const halo = g.createRadialGradient(128, 116, 20, 128, 116, 124);
  halo.addColorStop(0, 'rgba(197, 158, 255, 0.35)');
  halo.addColorStop(1, 'rgba(197, 158, 255, 0)');
  g.fillStyle = halo;
  g.fillRect(0, 0, s, s);
  const body = new Path2D();
  body.moveTo(66, 132);
  body.bezierCurveTo(62, 48, 194, 48, 190, 132);
  body.bezierCurveTo(192, 168, 196, 196, 204, 214);
  for (let k = 0; k < 5; k++) {
    const x0 = 204 - k * 30;
    body.quadraticCurveTo(x0 - 8, 196, x0 - 15, 206);
    body.quadraticCurveTo(x0 - 22, 222, x0 - 30, 210);
  }
  body.bezierCurveTo(60, 196, 66, 168, 66, 132);
  const fill = g.createLinearGradient(0, 50, 0, 220);
  fill.addColorStop(0, 'rgba(255, 255, 255, 0.98)');
  fill.addColorStop(0.65, 'rgba(238, 230, 255, 0.92)');
  fill.addColorStop(1, 'rgba(197, 158, 255, 0.45)');
  g.shadowColor = 'rgba(214, 196, 255, 0.95)';
  g.shadowBlur = 26;
  g.fillStyle = fill;
  g.fill(body);
  g.shadowBlur = 0;
  g.fillStyle = '#120C1C';
  g.beginPath();
  g.ellipse(104, 118, 11, 16, -0.1, 0, Math.PI * 2);
  g.ellipse(152, 118, 11, 16, 0.1, 0, Math.PI * 2);
  g.fill();
  g.beginPath();
  g.ellipse(128, 150, 8, 10, 0, 0, Math.PI * 2);
  g.fill();
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** A soft round spark, for embers. */
export function sparkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 64;
  const g = c.getContext('2d')!;
  const r = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  r.addColorStop(0, 'rgba(255, 240, 200, 1)');
  r.addColorStop(0.25, 'rgba(255, 170, 70, 0.9)');
  r.addColorStop(1, 'rgba(255, 90, 20, 0)');
  g.fillStyle = r;
  g.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
}

/** A person: a rounded body and a head, about 1.3 m, standing on y = 0. */
export function personGeometry(): THREE.BufferGeometry {
  const body = new THREE.CapsuleGeometry(0.17, 0.6, 6, 12);
  body.translate(0, 0.47, 0);
  const head = new THREE.SphereGeometry(0.13, 14, 10);
  head.translate(0, 1.07, 0);
  const g = mergeGeometries([body, head])!;
  body.dispose();
  head.dispose();
  return g;
}

const NOISE = /* glsl */ `
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
}
float fbm(vec2 p) { float v = 0.0; float a = 0.5; for (int i = 0; i < 4; i++) { v += a * noise(p); p *= 2.03; a *= 0.5; } return v; }
`;

/** Flames: camera-facing quads (turning only about the vertical), shaped and coloured by noise. */
export function flameMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed;
        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float sx = length(instanceMatrix[0].xyz);
        float sy = length(instanceMatrix[1].xyz);
        vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
        vec3 pos = center + right * position.x * sx + vec3(0.0, 1.0, 0.0) * (position.y + 0.5) * sy;
        gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec2 vUv;
      varying float vSeed;
      ${NOISE}
      void main() {
        vec2 uv = vUv;
        // the flame climbs through warped noise, so its edge licks rather than slides
        vec2 q = vec2(uv.x * 2.2 + vSeed * 13.0, uv.y * 1.6 - time * 1.9 - vSeed * 7.0);
        vec2 warp = vec2(fbm(q), fbm(q + vec2(5.2, 1.3))) - 0.5;
        float sway = (noise(vec2(time * 1.3 + vSeed * 9.0, 0.0)) - 0.5) * 0.2 * uv.y * uv.y;
        float x = uv.x - 0.5 - sway + warp.x * 0.24 * uv.y;
        // a teardrop: round and full near the floor, drawn up to a point
        float width = 0.42 * sqrt(max(0.0, 1.0 - uv.y)) * smoothstep(-0.06, 0.24, uv.y);
        float shape = 1.0 - smoothstep(width * 0.2, width, abs(x));
        // the top breaks into tongues
        float n = fbm(vec2(uv.x * 4.0 + vSeed * 17.0 + warp.y, uv.y * 3.0 - time * 3.0 - vSeed * 5.0));
        float f = clamp(shape - (1.0 - n) * uv.y * 0.95, 0.0, 1.0);
        f *= smoothstep(0.0, 0.1, uv.y);
        f = smoothstep(0.04, 0.8, f);
        vec3 col = mix(vec3(0.55, 0.06, 0.02), vec3(1.0, 0.36, 0.06), smoothstep(0.0, 0.55, f));
        col = mix(col, vec3(1.0, 0.82, 0.46), smoothstep(0.72, 1.0, f) * (1.0 - uv.y));
        gl_FragColor = vec4(col * (0.45 + 0.55 * f), f * 0.6);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

/** Smoke under the ceiling: two layers of drifting noise over the simulated density. */
export function smokeMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map }, time: { value: 0 }, layer: { value: 0 } },
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      uniform float time;
      uniform float layer;
      varying vec2 vUv;
      ${NOISE}
      void main() {
        float s = texture2D(map, vec2(vUv.x, 1.0 - vUv.y)).r;
        vec2 p = vUv * vec2(10.0, 7.0) + layer * 3.7;
        vec2 warp = vec2(fbm(p + time * 0.05), fbm(p - time * 0.04 + 5.2));
        float n = fbm(p * 1.3 + warp * 1.6 + vec2(time * 0.06, -time * 0.03));
        float a = smoothstep(0.04, 0.85, s) * (0.45 + 0.75 * n) * (layer > 0.5 ? 0.45 : 0.7);
        vec3 dark = vec3(0.10, 0.085, 0.12);
        vec3 lit = vec3(0.36, 0.33, 0.42);
        vec3 c = mix(lit, dark, clamp(s * 1.2 - n * 0.3, 0.0, 1.0));
        gl_FragColor = vec4(c, clamp(a, 0.0, 0.92));
      }`,
    transparent: true,
    depthWrite: false,
  });
}

/** A ghost: a round head over a skirt that ripples at the hem. Pivot at its middle; +z is its face. */
export function ghostGeometry(): THREE.BufferGeometry {
  const pts = [
    [0.001, 1.0], [0.16, 0.975], [0.26, 0.91], [0.315, 0.8], [0.335, 0.66], [0.345, 0.5],
    [0.36, 0.35], [0.385, 0.2], [0.42, 0.06], [0.44, 0.0],
  ].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 40);
  g.translate(0, -0.5, 0);
  return g;
}

/**
 * The ghost's material: pale and see-through, brightest at the rim, with two dark eyes and an "o" of a
 * mouth painted on the side that faces you. The hem waves; each ghost on its own beat.
 */
export function ghostMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexShader: /* glsl */ `
      uniform float time;
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vCol;
      void main() {
        vUv = uv;
        float seed = float(gl_InstanceID) * 1.7;
        vec3 p = position;
        float hem = smoothstep(-0.18, -0.5, p.y);
        float ang = atan(p.z, p.x);
        p.y += sin(ang * 7.0 + time * 5.0 + seed) * 0.07 * hem;
        p.xz *= 1.0 + sin(ang * 4.0 - time * 3.0 + seed) * 0.07 * hem;
        p.x += sin(time * 1.8 + seed + p.y * 2.0) * 0.04 * (0.5 - p.y);
        #ifdef USE_INSTANCING_COLOR
          vCol = instanceColor;
        #else
          vCol = vec3(1.0);
        #endif
        vec4 mv = modelViewMatrix * instanceMatrix * vec4(p, 1.0);
        vN = normalize(normalMatrix * mat3(instanceMatrix) * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vCol;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
        float su = fract(vUv.x + 0.5) - 0.5;
        float eye = length(vec2((abs(su) - 0.055) * 2.2, (vUv.y - 0.3) * 0.95));
        float mouth = length(vec2(su * 2.2, (vUv.y - 0.44) * 0.7));
        vec3 body = mix(vec3(0.74, 0.68, 1.0), vec3(1.0, 0.98, 1.0), rim) * vCol * 1.7;
        float a = (0.42 + 0.5 * rim) * (1.0 - smoothstep(0.72, 1.0, vUv.y));
        if (eye < 0.05 || mouth < 0.032) { body = vec3(0.04, 0.02, 0.08); a = 0.92; }
        gl_FragColor = vec4(body, a);
      }`,
    transparent: true,
    depthWrite: false,
    toneMapped: false,
  });
}

/**
 * A ghost in the shape of the guest who was lost: the same character, see-through, brightest at its
 * edges, fading out below the knees, with faint bands drifting up through it.
 */
export function ghostBodyMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { time: { value: 0 } },
    vertexColors: true,
    vertexShader: /* glsl */ `
      uniform float time;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vCol;
      varying float vH;
      varying float vLit;
      void main() {
        vec3 p = position;
        float h = clamp(p.y / 1.72, 0.0, 1.0);
        float seed = float(gl_InstanceID) * 1.3;
        p.x += sin(time * 2.4 + p.y * 5.0 + seed) * 0.06 * (1.0 - h);
        p.z += cos(time * 2.0 + p.y * 4.0 + seed) * 0.05 * (1.0 - h);
        vH = h;
        vCol = color;
        #ifdef USE_INSTANCING_COLOR
          vLit = instanceColor.r;
        #else
          vLit = 1.0;
        #endif
        #ifdef USE_INSTANCING
          mat4 im = instanceMatrix;
        #else
          mat4 im = mat4(1.0);
        #endif
        vec4 mv = modelViewMatrix * im * vec4(p, 1.0);
        vN = normalize(normalMatrix * mat3(im) * normal);
        vV = normalize(-mv.xyz);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform float time;
      varying vec3 vN;
      varying vec3 vV;
      varying vec3 vCol;
      varying float vH;
      varying float vLit;
      void main() {
        float rim = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 1.8);
        float lum = dot(vCol, vec3(0.3, 0.59, 0.11));
        vec3 col = mix(vec3(0.55, 0.6, 1.0) * (0.55 + lum * 1.6), vec3(0.96, 0.97, 1.0), rim) * 1.6 * vLit;
        float bands = 0.82 + 0.18 * sin(vH * 42.0 - time * 4.0);
        float a = (0.14 + 0.66 * rim) * smoothstep(0.02, 0.5, vH) * bands;
        gl_FragColor = vec4(col, a * min(1.0, vLit));
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}

/** Real flames: each billboard plays its own slice of filmed fire (Mixkit), added onto the scene. */
export function videoFlameMaterial(map: THREE.Texture): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { map: { value: map } },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        vUv = uv;
        vSeed = aSeed;
        vec3 center = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float sx = length(instanceMatrix[0].xyz);
        float sy = length(instanceMatrix[1].xyz);
        vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
        vec3 pos = center + right * position.x * sx + vec3(0.0, 1.0, 0.0) * (position.y + 0.5) * sy;
        gl_Position = projectionMatrix * viewMatrix * vec4(pos, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D map;
      varying vec2 vUv;
      varying float vSeed;
      void main() {
        float w = 0.46;
        float s = fract(abs(vSeed) * 7.13);
        float ux = s > 0.5 ? 1.0 - vUv.x : vUv.x;
        vec2 uv = vec2(fract(s * 3.7) * (1.0 - w) + ux * w, vUv.y * 0.94);
        vec3 c = texture2D(map, uv).rgb;
        // a soft flame-shaped window: wide at the base, narrowing and fading toward the top
        float hw = 0.5 - 0.24 * vUv.y;
        float side = 1.0 - smoothstep(hw * 0.45, hw, abs(vUv.x - 0.5));
        float top = 1.0 - smoothstep(0.62, 1.0, vUv.y);
        float base = smoothstep(0.0, 0.1, vUv.y);
        float k = side * top * base;
        gl_FragColor = vec4(c * 1.4 * k, max(c.r, max(c.g, c.b)) * k);
      }`,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    toneMapped: false,
  });
}
