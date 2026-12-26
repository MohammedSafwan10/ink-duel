import * as THREE from 'three/webgpu';
import { float, positionLocal, sin, uniform, vec3 } from 'three/tsl';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { COURT } from '../core/physics';
import { seeded } from '../core/match';
import { canvasTexture, inkMaterial, PAPER, SOFT } from './ink';

const rnd = seeded(12);
const range = (a: number, b: number) => a + rnd() * (b - a);

function box(w: number, h: number, d: number, x: number, y: number, z: number, ry = 0) {
  const g = new THREE.BoxGeometry(w, h, d);
  g.rotateY(ry);
  g.translate(x, y, z);
  return g;
}

function merged(parts: THREE.BufferGeometry[], mat: THREE.Material) {
  return new THREE.Mesh(mergeGeometries(parts.map((p) => (p.index ? p.toNonIndexed() : p))), mat);
}

function deck() {
  const W = 13, D = 25, S = 80;
  const map = canvasTexture(W * S, D * S, (g) => {
    g.fillStyle = '#d9d4c6';
    g.fillRect(0, 0, W * S, D * S);
    const plank = 0.34 * S;
    for (let x = 0; x < W * S; x += plank) {
      g.fillStyle = `rgba(40,35,28,${range(0, 0.17)})`;
      g.fillRect(x, 0, plank, D * S);
      for (let i = 0; i < 90; i++) {
        g.strokeStyle = `rgba(30,25,20,${range(0.05, 0.3)})`;
        g.lineWidth = range(0.5, 2.5);
        const gx = x + range(2, plank - 2), gy = range(0, D * S), len = range(20, 240);
        g.beginPath();
        g.moveTo(gx, gy);
        g.quadraticCurveTo(gx + range(-5, 5), gy + len / 2, gx + range(-3, 3), gy + len);
        g.stroke();
      }
      g.strokeStyle = 'rgba(20,16,12,0.5)';
      g.lineWidth = 2.5;
      g.beginPath();
      g.moveTo(x, 0);
      for (let y = 0; y <= D * S; y += 90) g.lineTo(x + range(-1.5, 1.5), y);
      g.stroke();
      for (let y = range(0, 3 * S); y < D * S; y += range(2.5, 4) * S) g.fillRect(x, y, plank, 1), g.strokeRect(x, y, plank, 1);
    }
    // court lines, dry-brush white
    const line = (x0: number, z0: number, x1: number, z1: number) => {
      for (let i = 0; i < 5; i++) {
        g.strokeStyle = `rgba(255,254,248,${range(0.55, 0.95)})`;
        g.lineWidth = range(2.5, 5);
        g.beginPath();
        g.moveTo((x0 + W / 2) * S + range(-2, 2), (z0 + D / 2) * S + range(-2, 2));
        g.lineTo((x1 + W / 2) * S + range(-2, 2), (z1 + D / 2) * S + range(-2, 2));
        g.stroke();
      }
    };
    const w = COURT.halfWidth, l = COURT.halfLength;
    for (const z of [-l, -l + 0.75, -2, 2, l - 0.75, l]) line(-w, z, w, z);
    for (const x of [-w, w]) line(x, -l, x, l);
    line(0, -l, 0, -2);
    line(0, 2, 0, l);
  });
  const m = new THREE.Mesh(new THREE.PlaneGeometry(W, D), inkMaterial(1, { map, haze: 0.5 }));
  m.rotation.x = -Math.PI / 2;
  return m;
}

function railings() {
  const parts: THREE.BufferGeometry[] = [];
  const run = (x0: number, z0: number, x1: number, z1: number) => {
    const len = Math.hypot(x1 - x0, z1 - z0), ang = Math.atan2(x1 - x0, z1 - z0);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    for (const [y, h] of [[0.95, 0.11], [0.68, 0.06], [0.2, 0.09]]) parts.push(box(0.09, h, len, cx, y, cz, ang));
    const n = Math.round(len / 0.62);
    for (let i = 0; i <= n; i++) {
      const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
      const post = i % 5 === 0;
      parts.push(box(post ? 0.17 : 0.07, post ? 1.16 : 0.66, post ? 0.17 : 0.07, x, post ? 0.58 : 0.62, z, ang));
      if (post) {
        const knob = new THREE.SphereGeometry(0.11, 10, 8);
        knob.scale(1, 1.25, 1);
        knob.translate(x, 1.27, z);
        parts.push(knob);
      }
    }
  };
  run(-6.4, -12.4, 6.4, -12.4);
  run(-6.4, -12.4, -6.4, 12.4);
  run(6.4, -12.4, 6.4, 12.4);
  return merged(parts, inkMaterial(0.55));
}

/** A tiled temple roof with swept-up eaves, running along z. */
function tiledRoof(length: number, depth: number, rise: number) {
  const group = new THREE.Group();
  const profile = (t: number, z: number) => {
    const sweep = Math.pow(Math.abs(z) / (length / 2), 5) * 0.55 * (1 - t);
    return new THREE.Vector3(t * depth, Math.pow(t, 1.6) * rise + sweep, z);
  };
  const surface = new THREE.PlaneGeometry(1, 1, 12, 30);
  const pos = surface.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const v = profile(pos.getX(i) + 0.5, pos.getY(i) * length);
    pos.setXYZ(i, v.x, v.y - 0.06, v.z);
  }
  surface.computeVertexNormals();
  group.add(new THREE.Mesh(surface, inkMaterial(0.5)));
  const ribs: THREE.BufferGeometry[] = [];
  for (let z = -length / 2; z <= length / 2; z += 0.36) {
    const curve = new THREE.CatmullRomCurve3([0, 0.25, 0.5, 0.75, 1].map((t) => profile(t, z)));
    ribs.push(new THREE.TubeGeometry(curve, 14, 0.075, 6));
    const cap = new THREE.CylinderGeometry(0.1, 0.1, 0.09, 10);
    cap.rotateZ(Math.PI / 2);
    cap.translate(0, profile(0, z).y, z);
    ribs.push(cap);
  }
  group.add(merged(ribs, inkMaterial(0.62)));
  const ridge = new THREE.CatmullRomCurve3(
    Array.from({ length: 9 }, (_, i) => profile(1, (i / 8 - 0.5) * length).add(new THREE.Vector3(0, 0.15, 0))));
  group.add(new THREE.Mesh(new THREE.TubeGeometry(ridge, 30, 0.17, 8), inkMaterial(0.25)));
  return group;
}

function pagoda(tiers: number) {
  const parts: THREE.BufferGeometry[] = [], roofs: THREE.BufferGeometry[] = [];
  let y = 0, w = 4.4;
  for (let i = 0; i < tiers; i++) {
    parts.push(box(w * 0.62, 1.5, w * 0.62, 0, y + 0.75, 0));
    for (let k = -2; k <= 2; k++) parts.push(box(0.1, 1.5, 0.1, (k * w * 0.62) / 4.4, y + 0.75, w * 0.32));
    const roof = new THREE.LatheGeometry(
      [new THREE.Vector2(w * 0.86, 0.22), new THREE.Vector2(w * 0.66, 0.1), new THREE.Vector2(w * 0.3, 0.85), new THREE.Vector2(0.1, 1.0)],
      4);
    roof.rotateY(Math.PI / 4);
    roof.translate(0, y + 1.4, 0);
    roofs.push(roof);
    y += 2.15;
    w *= 0.84;
  }
  const spire = new THREE.CylinderGeometry(0.04, 0.1, 3.2, 6);
  spire.translate(0, y + 1.2, 0);
  roofs.push(spire);
  for (let i = 0; i < 6; i++) {
    const ring = new THREE.TorusGeometry(0.22 - i * 0.018, 0.035, 6, 12);
    ring.rotateX(Math.PI / 2);
    ring.translate(0, y + 0.8 + i * 0.3, 0);
    roofs.push(ring);
  }
  const g = new THREE.Group();
  g.add(merged(parts, inkMaterial(0.66, { haze: 0.8 })), merged(roofs, inkMaterial(0.3, { haze: 0.8 })));
  return g;
}

/** A flat bough of needle strokes, painted the way a brush would lay them. */
function boughTexture() {
  return canvasTexture(512, 256, (g) => {
    for (let c = 0; c < 46; c++) {
      const x = 256 + range(-190, 190);
      const y = 150 + range(-42, 30) - (1 - Math.abs(x - 256) / 190) * 34;
      const wash = g.createRadialGradient(x, y, 0, x, y, 46);
      wash.addColorStop(0, 'rgba(38,38,36,0.42)');
      wash.addColorStop(1, 'rgba(38,38,36,0)');
      g.fillStyle = wash;
      g.fillRect(x - 46, y - 46, 92, 92);
      for (let i = 0; i < 34; i++) {
        const a = range(-Math.PI, 0.15), len = range(16, 42);
        g.strokeStyle = `rgba(18,18,16,${range(0.45, 0.95)})`;
        g.lineWidth = range(0.8, 2.4);
        g.beginPath();
        g.moveTo(x, y + 8);
        g.lineTo(x + Math.cos(a) * len * 1.3, y + 8 + Math.sin(a) * len * 0.75);
        g.stroke();
      }
    }
  });
}

function pine(scale: number) {
  const g = new THREE.Group();
  const trunk: THREE.BufferGeometry[] = [];
  const limb = (pts: [number, number, number][], r: number) => {
    const curve = new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p)));
    const tube = new THREE.TubeGeometry(curve, 24, r, 9);
    // taper toward the tip and roughen the bark
    const pos = tube.attributes.position, centre = new THREE.Vector3(), v = new THREE.Vector3();
    for (let i = 0; i < pos.count; i++) {
      const t = Math.floor(i / 10) / 24;
      curve.getPointAt(t, centre);
      v.fromBufferAttribute(pos, i).sub(centre).multiplyScalar(1.35 - t * 0.9 + Math.sin(i * 12.9) * 0.12);
      v.add(centre);
      pos.setXYZ(i, v.x, v.y, v.z);
    }
    trunk.push(tube);
    return curve.getPoint(1);
  };
  limb([[0, -2, 0], [0.5, 0.2, 0], [-0.1, 1.6, 0.2], [0.6, 3.0, 0], [0.1, 4.1, 0]], 0.2);
  const tips = [
    new THREE.Vector3(0.1, 4.3, 0),
    limb([[0.1, 1.5, 0.1], [-1.2, 2.1, 0], [-2.4, 2.0, 0.3]], 0.09),
    limb([[0.5, 2.7, 0], [1.5, 3.1, 0.2], [2.3, 3.0, 0]], 0.08),
    limb([[0.3, 3.4, 0], [-0.9, 3.6, -0.3], [-1.6, 3.5, -0.2]], 0.06),
  ];
  const map = boughTexture();
  const needles = washMaterial(map);
  for (const tip of tips) {
    for (let i = 0; i < 2; i++) {
      const bough = new THREE.Mesh(new THREE.PlaneGeometry(2.5 - i * 0.6, 1.2 - i * 0.3), needles);
      bough.position.set(tip.x + range(-0.3, 0.3), tip.y + 0.15 + i * 0.25, tip.z + 0.15 + i * 0.1);
      bough.layers.set(SOFT);
      g.add(bough);
    }
  }
  g.add(merged(trunk, inkMaterial(0.3)));
  g.scale.setScalar(scale);
  return g;
}

const washMaterial = (map: THREE.Texture) =>
  new THREE.MeshBasicNodeMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide });

/** The whole distant landscape, painted once onto a curved screen. */
function backdrop() {
  const W = 4096, H = 1200, horizon = 800;
  const map = canvasTexture(W, H, (g) => {
    g.fillStyle = '#efebe0';
    g.fillRect(0, 0, W, H);
    const soft = (x: number, y: number, r: number, rgb: string, a: number) => {
      const grad = g.createRadialGradient(x, y, 0, x, y, r);
      grad.addColorStop(0, `rgba(${rgb},${a})`);
      grad.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = grad;
      g.fillRect(x - r, y - r, r * 2, r * 2);
    };
    for (let i = 0; i < 70; i++) soft(range(0, W), range(0, 520), range(120, 380), '150,146,136', range(0.02, 0.07));
    g.strokeStyle = 'rgba(70,66,60,0.35)';
    g.lineWidth = 3;
    g.fillStyle = 'rgba(190,184,170,0.35)';
    g.beginPath();
    g.arc(W * 0.6, 340, 96, 0, Math.PI * 2);
    g.fill();

    const range_ = (base: number, peaks: number, tall: number, shade: number, alpha: number) => {
      const pts: number[] = new Array(W / 4 + 1).fill(base);
      for (let k = 0; k < peaks; k++) {
        const px = ((k + range(0.15, 0.85)) / peaks) * W, h = tall * range(0.45, 1), wide = range(120, 330);
        for (let i = 0; i < pts.length; i++) {
          const d = Math.abs(i * 4 - px) / wide;
          if (d < 3) pts[i] = Math.min(pts[i], base - h * Math.exp(-Math.pow(d, 1.5) * 1.6));
        }
      }
      let n = 0;
      for (let i = 0; i < pts.length; i++) {
        n = n * 0.8 + range(-1, 1) * 5;
        pts[i] += n + Math.sin(i * 0.19) * 4;
      }
      const top = Math.min(...pts);
      const fill = g.createLinearGradient(0, top, 0, base + 30);
      fill.addColorStop(0, `rgba(${shade},${shade},${shade - 4},${alpha})`);
      fill.addColorStop(0.55, `rgba(${shade + 30},${shade + 30},${shade + 24},${alpha * 0.55})`);
      fill.addColorStop(1, `rgba(${shade + 40},${shade + 40},${shade + 30},0)`);
      g.fillStyle = fill;
      g.beginPath();
      g.moveTo(0, H);
      pts.forEach((y, i) => g.lineTo(i * 4, y));
      g.lineTo(W, H);
      g.fill();
      // wet edge along the ridge and dry strokes down the faces
      g.strokeStyle = `rgba(${shade - 30},${shade - 30},${shade - 34},${alpha * 0.55})`;
      g.lineWidth = 2.5;
      g.beginPath();
      pts.forEach((y, i) => (i ? g.lineTo(i * 4, y) : g.moveTo(0, y)));
      g.stroke();
      for (let i = 0; i < 1500; i++) {
        const k = Math.floor(range(0, pts.length - 1)), depth = Math.pow(range(0, 1), 2) * (base - pts[k]) * 0.6;
        soft(k * 4 + range(-12, 12), pts[k] + depth + 8, range(5, 22), `${shade - 40},${shade - 40},${shade - 44}`, alpha * 0.2);
      }
      return pts;
    };
    const mist = (y: number, h: number, a: number) => {
      for (let i = 0; i < 90; i++) {
        g.save();
        g.translate(range(0, W), y + range(-h, h) * 0.4);
        g.scale(range(3, 7), 1);
        soft(0, 0, h, '239,235,224', a);
        g.restore();
      }
    };
    range_(horizon - 40, 6, 520, 168, 0.55);
    mist(horizon - 90, 70, 0.75);
    range_(horizon + 20, 7, 360, 130, 0.7);
    mist(horizon - 20, 60, 0.8);
    const near = range_(horizon + 110, 9, 250, 92, 0.85);
    // pine woods along the nearest ridge
    for (let i = 0; i < 900; i++) {
      const k = Math.floor(range(0, near.length - 1)), s = range(9, 24);
      const x = k * 4, y = near[k] + range(4, 60);
      if (y > horizon + 70) continue;
      g.fillStyle = `rgba(48,48,44,${range(0.25, 0.6)})`;
      for (let t = 0; t < 3; t++) {
        g.beginPath();
        g.moveTo(x, y - s + t * s * 0.3);
        g.lineTo(x - s * (0.22 + t * 0.09), y - s * 0.4 + t * s * 0.3);
        g.lineTo(x + s * (0.22 + t * 0.09), y - s * 0.4 + t * s * 0.3);
        g.fill();
      }
    }
    mist(horizon + 95, 70, 0.9);
    // the town far below
    for (let row = 0; row < 3; row++)
      for (let x = range(0, 80); x < W; x += range(90, 210)) {
        const y = horizon + 130 + row * 75 + range(-25, 25), w = range(60, 130) * (1 + row * 0.25), h = w * 0.3;
        const a = 0.25 + row * 0.16;
        g.fillStyle = `rgba(62,60,54,${a})`;
        g.beginPath();
        g.moveTo(x - w * 0.62, y);
        g.quadraticCurveTo(x - w * 0.36, y - h * 0.25, x - w * 0.28, y - h);
        g.lineTo(x + w * 0.28, y - h);
        g.quadraticCurveTo(x + w * 0.36, y - h * 0.25, x + w * 0.62, y);
        g.fill();
        g.fillStyle = `rgba(150,144,130,${a * 0.7})`;
        g.fillRect(x - w * 0.34, y, w * 0.68, h * 0.9);
      }
    mist(horizon + 250, 70, 0.55);
    g.strokeStyle = 'rgba(30,28,24,0.7)';
    g.lineWidth = 3;
    for (let i = 0; i < 9; i++) {
      const x = W * 0.36 + i * 46 + range(-20, 20), y = 330 + range(-60, 60) + i * 7, s = range(9, 17);
      g.beginPath();
      g.moveTo(x - s, y - s * 0.4);
      g.quadraticCurveTo(x - s * 0.4, y - s * 0.6, x, y);
      g.quadraticCurveTo(x + s * 0.4, y - s * 0.6, x + s, y - s * 0.4);
      g.stroke();
    }
  });
  const radius = 85, height = 58, arc = 2.7;
  const geo = new THREE.CylinderGeometry(radius, radius, height, 64, 1, true, Math.PI - arc / 2, arc);
  const mat = new THREE.MeshBasicNodeMaterial({ map, side: THREE.BackSide });
  const mesh = new THREE.Mesh(geo, mat);
  // put the painted horizon at eye height, and flip so the texture reads correctly from inside
  mesh.position.set(0, 2.5 - height * (0.5 - (H - horizon) / H), 5);
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.x = -1;
  mesh.layers.set(SOFT);
  return mesh;
}

/** Tall cloth banners that ripple in the wind. */
function banners() {
  const map = canvasTexture(128, 512, (g) => {
    g.fillStyle = '#e7e2d4';
    g.fillRect(0, 0, 128, 512);
    g.fillStyle = '#1b1712';
    g.fillRect(0, 0, 128, 26);
    g.fillRect(8, 40, 4, 460);
    g.fillRect(116, 40, 4, 460);
    g.font = '86px "Hiragino Mincho ProN", serif';
    g.textAlign = 'center';
    ['墨', '決', '闘'].forEach((c, i) => g.fillText(c, 64, 150 + i * 118));
  });
  const time = uniform(0);
  const group = new THREE.Group();
  const poles: THREE.BufferGeometry[] = [];
  for (const s of [-1, 1]) {
    const x = s * 5.6, z = -11.6;
    const geo = new THREE.PlaneGeometry(0.85, 3.2, 6, 24);
    const mat = new THREE.MeshBasicNodeMaterial({ map, side: THREE.DoubleSide });
    const loose = float(0.5).sub(positionLocal.y.div(3.2));
    mat.positionNode = positionLocal.add(vec3(0, 0, sin(time.mul(2.3).add(positionLocal.y.mul(2.6)).add(s)).mul(loose).mul(0.22)));
    const cloth = new THREE.Mesh(geo, mat);
    cloth.position.set(x, 2.75, z);
    group.add(cloth);
    poles.push(box(0.07, 4.6, 0.07, x - 0.47, 2.3, z), box(1.05, 0.06, 0.06, x, 4.37, z));
  }
  group.add(merged(poles, inkMaterial(0.2)));
  return { group, update(dt: number) { time.value += dt; } };
}

function net() {
  const hw = COURT.halfWidth + 0.25, top = COURT.netHeight, bottom = 0.55;
  const mesh = canvasTexture(2048, 320, (g) => {
    g.strokeStyle = 'rgba(30,27,22,0.85)';
    g.lineWidth = 4.5;
    for (let x = 1; x <= 2048; x += 32) { g.beginPath(); g.moveTo(x, 0); g.lineTo(x + range(-2, 2), 320); g.stroke(); }
    for (let y = 1; y <= 320; y += 32) { g.beginPath(); g.moveTo(0, y); g.lineTo(2048, y + range(-1.5, 1.5)); g.stroke(); }
  });

  const amp = uniform(0), hitX = uniform(0), hitY = uniform(1), time = uniform(0);
  const bend = (m: THREE.MeshBasicNodeMaterial) => {
    const d = positionLocal.xy.sub(vec3(hitX, hitY, 0).xy).length();
    const wave = sin(time.mul(26).sub(d.mul(7))).mul(amp).mul(float(1).div(d.mul(d).mul(1.5).add(1)));
    m.positionNode = positionLocal.add(vec3(0, 0, wave));
    return m;
  };
  const group = new THREE.Group();
  const cord = new THREE.PlaneGeometry(2 * hw, top - bottom, 60, 8);
  cord.translate(0, (top + bottom) / 2, 0);
  const cordMat = new THREE.MeshBasicNodeMaterial({ map: mesh, transparent: true, depthWrite: false, side: THREE.DoubleSide });
  const cords = new THREE.Mesh(cord, bend(cordMat));
  cords.layers.set(SOFT);
  group.add(cords);
  const tape = new THREE.BoxGeometry(2 * hw, 0.09, 0.03, 60, 1, 1);
  tape.translate(0, top, 0);
  group.add(new THREE.Mesh(tape, bend(inkMaterial(0.95))));
  const posts = [-1, 1].map((s) => {
    const p = new THREE.CylinderGeometry(0.065, 0.085, top + 0.18, 10);
    p.translate(s * (hw + 0.05), (top + 0.18) / 2, 0);
    return p;
  });
  group.add(merged(posts, inkMaterial(0.35)));
  return {
    group,
    ripple(x: number, y: number) { hitX.value = x; hitY.value = y; amp.value = 0.22; },
    update(dt: number) { time.value += dt; amp.value *= Math.exp(-dt * 3.2); },
  };
}

function leaves(scene: THREE.Scene) {
  const shape = new THREE.Shape();
  shape.moveTo(0, -0.09);
  shape.quadraticCurveTo(0.065, 0, 0, 0.11);
  shape.quadraticCurveTo(-0.065, 0, 0, -0.09);
  const count = 26;
  const mesh = new THREE.InstancedMesh(new THREE.ShapeGeometry(shape), inkMaterial(0.42), count);
  const items = Array.from({ length: count }, () => ({
    x: range(-10, 10), y: range(0, 7), z: range(-14, 9), phase: range(0, 6.3), spin: range(0.6, 2.2), fall: range(0.15, 0.45),
  }));
  const o = new THREE.Object3D();
  let t = 0;
  mesh.frustumCulled = false;
  scene.add(mesh);
  return (dt: number) => {
    t += dt;
    items.forEach((l, i) => {
      l.y -= l.fall * dt;
      l.x += (0.45 + Math.sin(t * 0.7 + l.phase) * 0.5) * dt;
      if (l.y < 0.03 || l.x > 11) { l.y = range(4, 7); l.x = range(-11, 6); }
      o.position.set(l.x, l.y, l.z);
      o.rotation.set(t * l.spin + l.phase, l.phase, Math.sin(t * l.spin) * 1.2);
      o.updateMatrix();
      mesh.setMatrixAt(i, o.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
  };
}

export function buildStage(scene: THREE.Scene) {
  scene.background = new THREE.Color(PAPER);
  scene.add(deck(), railings());
  const n = net();
  scene.add(n.group);

  const left = tiledRoof(15, 4.6, 2.9);
  left.position.set(-7.6, -0.2, -5.5);
  left.scale.x = -1;
  scene.add(left);
  const hall = tiledRoof(6, 2.6, 1.6);
  hall.rotation.y = -Math.PI / 2;
  hall.position.set(11, 0.8, -24);
  const hallB = tiledRoof(6, 2.6, 1.6);
  hallB.rotation.y = Math.PI / 2;
  hallB.position.set(11, 0.8, -24);
  const walls = [box(4.2, 2.2, 3.4, 11, -0.3, -24)];
  for (let i = -2; i <= 2; i++) walls.push(box(0.16, 2.4, 0.16, 11 + i * 1.2, -0.2, -22.2));
  walls.push(box(5.6, 0.25, 4.6, 11, -1.5, -24));
  scene.add(hall, hallB, merged(walls, inkMaterial(0.7, { haze: 0.8 })));

  const tower = pagoda(4);
  tower.position.set(-9, -2.5, -34);
  scene.add(tower);
  const big = pine(1.35);
  big.position.set(10.2, 0, -14.5);
  const mid = pine(0.75);
  mid.position.set(-4.5, -0.4, -22);
  const small = pine(0.95);
  small.position.set(-11, -1, -17);
  scene.add(big, mid, small);

  scene.add(backdrop());
  const flags = banners();
  scene.add(flags.group);
  // lower temple roofs, so the court reads as high above the grounds
  for (const [x, y, z, ry] of [[14, -4.5, -9, 0], [-17, -5, -21, 0.4], [3, -6.5, -23, Math.PI / 2], [15, -5.5, 3, Math.PI]]) {
    const roof = tiledRoof(9, 3.4, 2);
    roof.position.set(x, y, z);
    roof.rotation.y = ry;
    scene.add(roof);
  }
  const updateLeaves = leaves(scene);
  return {
    ripple: n.ripple,
    update(dt: number) { n.update(dt); flags.update(dt); updateLeaves(dt); },
  };
}
