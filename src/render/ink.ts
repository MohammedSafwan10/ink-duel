import * as THREE from 'three/webgpu';
import {
  cameraFar, cameraNear, cameraPosition, color, float, mix, mrt, mx_noise_float, normalView, normalWorld,
  output, pass, attribute, perspectiveDepthToViewZ, positionWorld, screenCoordinate, screenSize, screenUV, smoothstep,
  texture, uv, vec2, vec3,
} from 'three/tsl';

export const PAPER = 0xefebe0;
const LIGHT = vec3(0.35, 0.75, 0.55).normalize();

const grey = (v: number) => new THREE.Color().setRGB(v, v, v, THREE.SRGBColorSpace);

export interface InkOptions {
  map?: THREE.Texture;
  side?: THREE.Side;
  /** how strongly the distance haze applies, 0..1 */
  haze?: number;
  tint?: number;
  /** multiply by the painted vertex colours */
  painted?: boolean;
}

/** Three-tone ink wash with ragged tone boundaries and aerial perspective. */
export function inkMaterial(value: number, opts: InkOptions = {}) {
  const m = new THREE.MeshBasicNodeMaterial({ side: opts.side ?? THREE.DoubleSide });
  const wobble = mx_noise_float(positionWorld.mul(7)).mul(0.22);
  const grain = mx_noise_float(positionWorld.mul(vec3(38, 9, 38))).mul(0.5);
  const lambert = normalWorld.dot(LIGHT).add(wobble);
  const tone = mix(float(0.42), float(0.78), smoothstep(-0.12, -0.02, lambert))
    .add(smoothstep(0.52, 0.62, lambert).mul(0.34));
  const base: any = opts.tint !== undefined ? color(opts.tint) : color(grey(value));
  let col = base.mul(tone).mul(grain.mul(0.16).add(1));
  if (opts.painted) col = col.mul(attribute('color', 'vec4').rgb);
  if (opts.map) col = col.mul(texture(opts.map, uv()).rgb);
  const haze = smoothstep(13, 55, positionWorld.distance(cameraPosition)).mul(opts.haze ?? 0.92);
  m.colorNode = mix(col, color(PAPER), haze);
  return m;
}

export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  draw(c.getContext('2d')!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

export function blobTexture(rgb: string, seed = 1) {
  return canvasTexture(128, 128, (g) => {
    let s = seed;
    const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 26; i++) {
      const x = 64 + (r() - 0.5) * 56, y = 64 + (r() - 0.5) * 56, rad = 10 + r() * 24;
      const grad = g.createRadialGradient(x, y, 0, x, y, rad);
      grad.addColorStop(0, `rgba(${rgb},0.34)`);
      grad.addColorStop(0.75, `rgba(${rgb},0.16)`);
      grad.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
  });
}

/** Objects on this layer are drawn but get no brush outline (washes, net, shadows). */
export const SOFT = 1;

/** Scene pass, brush outlines from depth and normals, effects layer, paper. */
export function inkPipeline(renderer: THREE.WebGPURenderer, scene: THREE.Scene, fx: THREE.Scene, camera: THREE.PerspectiveCamera) {
  camera.layers.enable(SOFT);
  const main = pass(scene, camera, { samples: 4 });
  const solid = pass(scene, camera);
  const layers = new THREE.Layers();
  layers.set(0);
  solid.setLayers(layers);
  solid.setMRT(mrt({ output, normal: normalView }));
  const colorTex = main.getTextureNode('output');
  const normalTex = solid.getTextureNode('normal');
  const depthTex = solid.getTextureNode('depth');
  const effects = pass(fx, camera);

  const dist = (p: any) => perspectiveDepthToViewZ(depthTex.sample(p).r, cameraNear, cameraFar).negate();
  // wobble the sampling position so lines read as brush strokes
  const jitter = vec2(
    mx_noise_float(screenUV.mul(vec2(95, 60))),
    mx_noise_float(screenUV.mul(vec2(95, 60)).add(31)),
  ).mul(1.3).div(screenSize);
  const at = screenUV.add(jitter);
  const weight = mx_noise_float(screenUV.mul(vec2(26, 17))).mul(0.9).add(1.45);
  const px = weight.mul(screenSize.y.div(900)).div(screenSize);

  const d0 = dist(at);
  const n0 = normalTex.sample(at).xyz;
  let depthEdge: any = float(0);
  let normalEdge: any = float(0);
  for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const p = at.add(vec2(x, y).mul(px));
    depthEdge = depthEdge.add(dist(p).sub(d0));
    normalEdge = normalEdge.add(float(1).sub(normalTex.sample(p).xyz.dot(n0)).max(0));
  }
  const line = smoothstep(0.025, 0.09, depthEdge.abs().div(d0))
    .max(smoothstep(0.35, 0.9, normalEdge))
    .mul(float(1).sub(smoothstep(14, 48, d0).mul(0.85)))
    // empty sky has no normal: never ink it
    .mul(smoothstep(0.5, 0.8, n0.length()));

  const inked = mix(colorTex.rgb, color(0x0d0b09), line.mul(0.92));
  const withFx = mix(inked, effects.getTextureNode('output').rgb.div(effects.getTextureNode('output').a.max(0.001)),
    effects.getTextureNode('output').a.clamp(0, 1));

  const paper = mx_noise_float(screenCoordinate.mul(0.45)).mul(0.035)
    .add(mx_noise_float(screenCoordinate.mul(0.012)).mul(0.05)).add(1);
  const edge = smoothstep(0.35, 0.85, screenUV.sub(0.5).length());
  const pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputNode = withFx.mul(paper).mul(float(1).sub(edge.mul(0.28)));
  return pipeline;
}
