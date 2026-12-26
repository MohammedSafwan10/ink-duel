import * as THREE from 'three/webgpu';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { inkMaterial, blobTexture, SOFT } from '../render/ink';
import { aimBone, twoBoneIK } from './ik';
import type { Swing } from '../core/match';

const loader = new GLTFLoader();
export interface Assets { hero: THREE.Group; rival: THREE.Group; clips: THREE.AnimationClip[] }

export async function loadAssets(): Promise<Assets> {
  const base = `${import.meta.env.BASE_URL}models/`;
  const [hero, rival, anims] = await Promise.all(['hero', 'rival', 'anims'].map((n) => loader.loadAsync(`${base}${n}.glb`)));
  return { hero: hero.scene, rival: rival.scene, clips: anims.animations };
}

const ARM_R = ['upperarm_r', 'lowerarm_r', 'hand_r'] as const;
const LOCO = ['Sword_Idle', 'Jog_Fwd_Loop', 'Jog_Bwd_Loop', 'Jog_Left_Loop', 'Jog_Right_Loop'] as const;
const RACKET_REACH = 0.56;
const ARM_REACH = 0.53;

const V = () => new THREE.Vector3();
const ease = (t: number) => t * t * (3 - 2 * t);
const clamp01 = THREE.MathUtils.clamp;

function buildRacket() {
  const g = new THREE.Group();
  const wood = inkMaterial(0.32, { haze: 0 });
  const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.019, 0.022, 0.17, 10), inkMaterial(0.12, { haze: 0 }));
  grip.position.y = 0.01;
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.012, 0.3, 8), wood);
  shaft.position.y = 0.24;
  const frame = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.012, 8, 40), wood);
  frame.scale.set(1, 1.28, 1);
  frame.position.y = RACKET_REACH - 0.02;
  g.add(grip, shaft, frame);
  const strings = inkMaterial(0.6, { haze: 0 });
  for (let i = -4; i <= 4; i++) {
    const x = i * 0.024;
    const h = 2 * 0.147 * Math.sqrt(1 - (x / 0.115) ** 2);
    const v = new THREE.Mesh(new THREE.BoxGeometry(0.0022, h, 0.0022), strings);
    v.position.set(x, frame.position.y, 0);
    g.add(v);
  }
  for (let i = -5; i <= 5; i++) {
    const y = i * 0.025;
    const w = 2 * 0.115 * Math.sqrt(1 - (y / 0.147) ** 2);
    const h = new THREE.Mesh(new THREE.BoxGeometry(w, 0.0022, 0.0022), strings);
    h.position.set(0, frame.position.y + y, 0);
    g.add(h);
  }
  return g;
}

export interface Frame {
  x: number; z: number; vx: number; vz: number;
  swing: Swing | null;
  lookAt: THREE.Vector3 | null;
}

export class Duelist {
  root = new THREE.Group();
  readonly racket = buildRacket();
  private model: THREE.Group;
  private mixer: THREE.AnimationMixer;
  private actions = new Map<string, THREE.AnimationAction>();
  private bones: Record<string, THREE.Object3D> = {};
  private grip: [THREE.Object3D, THREE.Quaternion][] = [];
  private shadow: THREE.Mesh;
  private moveW = 0;
  private reaction: { name: string; t: number; push: number } | null = null;
  private lastSwing: Swing | null = null;
  private pose: Pose = READY();
  private from: Pose = READY();
  private move = { fwd: 0, left: 0 };
  private hop = 0;
  private crouch = 0.1;
  private split = 1;
  private lunge = 0;
  private lungeAt = new THREE.Vector3();

  constructor(model: THREE.Group, clips: THREE.AnimationClip[], readonly facing: 1 | -1) {
    this.model = model;
    const look: Record<string, number> = {
      kimono: 0, hakama: 0, obi: 0, skin: 0.95, hair: 0.04, feature: 0.02, tabi: 0.82, lacquer: 0.08, collar: 0.9, wrap: 0.14,
    };
    model.traverse((o) => {
      this.bones[o.name] = o;
      const mesh = o as THREE.SkinnedMesh;
      if (!mesh.isSkinnedMesh) return;
      const src = mesh.material as THREE.MeshStandardMaterial;
      const key = src.name;
      const srgb = src.color.clone().convertLinearToSRGB().r;
      mesh.material = inkMaterial(look[key] || (key === 'kimono' ? srgb + 0.12 : srgb), { haze: 0.6, painted: !!mesh.geometry.attributes.color });
      mesh.frustumCulled = false;
    });
    this.root.add(model);
    this.mixer = new THREE.AnimationMixer(model);
    for (const clip of clips) this.actions.set(clip.name, this.mixer.clipAction(clip));
    this.captureGrip(clips);
    this.mountRacket();
    for (const name of LOCO) this.actions.get(name)!.play();

    const shadowMat = new THREE.MeshBasicNodeMaterial({ map: blobTexture('20,16,12', 3), transparent: true, depthWrite: false });
    this.shadow = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), shadowMat);
    this.shadow.rotation.x = -Math.PI / 2;
    this.shadow.position.y = 0.012;
    this.shadow.layers.set(SOFT);
    this.root.add(this.shadow);
    this.root.rotation.y = facing === 1 ? 0 : Math.PI;
  }

  get skeletonRoot() { return this.model; }
  get clipNames() { return [...this.actions.keys()]; }
  bone(name: string) { return this.bones[name]; }

  /** finger pose for holding the racket, sampled from the sword idle clip */
  private captureGrip(clips: THREE.AnimationClip[]) {
    const clip = clips.find((c) => c.name === 'Sword_Idle')!;
    for (const track of clip.tracks) {
      const [name, prop] = track.name.split('.');
      if (prop !== 'quaternion' || !/^(thumb|index|middle|ring|pinky)_0\d_r$/.test(name) || !this.bones[name]) continue;
      this.grip.push([this.bones[name], new THREE.Quaternion().fromArray(track.values, 0)]);
    }
  }

  /** seat the handle inside the closed fist, measured from the posed fingers */
  private mountRacket() {
    for (const [bone, q] of this.grip) bone.quaternion.copy(q);
    this.model.updateMatrixWorld(true);
    const hand = this.bones.hand_r;
    const at = (n: string) => this.bones[n].getWorldPosition(V());
    const centre = V();
    const inside = ['index_01_r', 'index_03_r', 'middle_01_r', 'middle_03_r', 'thumb_02_r'];
    for (const n of inside) centre.add(at(n));
    centre.divideScalar(inside.length);
    const across = at('index_01_r').sub(at('pinky_01_r')).normalize();
    const along = at('middle_01_r').sub(at('hand_r')).normalize();
    const axis = across.addScaledVector(along, 0.55).normalize();
    this.racket.position.copy(centre);
    this.racket.quaternion.setFromUnitVectors(V().set(0, 1, 0), axis);
    this.model.add(this.racket);
    this.racket.updateMatrixWorld(true);
    hand.attach(this.racket);
  }

  /** the small ready hop as the opponent strikes */
  splitStep() { this.split = 0; }

  react(kind: 'Death01' | 'Celebration' | 'Hit_Chest', push = 0) {
    const action = this.actions.get(kind)!;
    action.reset().setLoop(THREE.LoopOnce, 1);
    action.clampWhenFinished = true;
    action.play();
    this.reaction = { name: kind, t: 0, push };
  }

  /** drop all transient animation state, for a new point */
  reset() {
    if (this.reaction) this.actions.get(this.reaction.name)!.stop();
    this.reaction = null;
    this.lastSwing = null;
    this.pose = READY();
    this.hop = 0;
  }

  update(dt: number, f: Frame) {
    const speed = Math.hypot(f.vx, f.vz);
    this.moveW += (clamp01(speed / 2.6, 0, 1) - this.moveW) * (1 - Math.exp(-dt * 12));
    // velocity in the character's own frame: +fwd toward opponent, +left
    const ease_ = 1 - Math.exp(-dt * 10);
    this.move.fwd += (f.vz * this.facing - this.move.fwd) * ease_;
    this.move.left += (f.vx * this.facing - this.move.left) * ease_;
    const { fwd, left } = this.move;
    const total = Math.abs(fwd) + Math.abs(left) || 1;
    const down = this.reaction ? clamp01(this.reaction.t / 0.15, 0, 1) : 0;
    const w = this.moveW * (1 - down);
    const weights = [
      (1 - this.moveW) * (1 - down),
      (w * Math.max(0, fwd)) / total, (w * Math.max(0, -fwd)) / total,
      (w * Math.max(0, left)) / total, (w * Math.max(0, -left)) / total,
    ];
    const rate = clamp01(speed / 3.4, 0.7, 1.5);
    LOCO.forEach((name, i) => {
      const action = this.actions.get(name)!;
      action.setEffectiveWeight(weights[i]);
      if (i) action.setEffectiveTimeScale(rate);
    });
    if (this.reaction) {
      this.reaction.t += dt;
      this.actions.get(this.reaction.name)!.setEffectiveWeight(down);
    }
    this.mixer.update(dt);

    const knock = this.reaction ? this.reaction.push * (1 - Math.exp(-this.reaction.t * 4)) : 0;
    this.root.position.set(f.x, 0, f.z - this.facing * knock);

    if (f.swing && f.swing !== this.lastSwing) {
      this.lastSwing = f.swing;
      this.from = clonePose(this.pose);
    }
    const sw = f.swing;
    const wantHop = sw && sw.contact.y > 2.15 ? clamp01(sw.contact.y - 2.15, 0, 0.85) : 0;
    const hopShape = sw ? Math.max(0, Math.sin(clamp01(sw.t / (sw.contactT * 2), 0, 1) * Math.PI)) : 0;
    this.hop += (wantHop * hopShape - this.hop) * (1 - Math.exp(-dt * 30));
    this.split = Math.min(1, this.split + dt / 0.26);
    const bounce = Math.sin(this.split * Math.PI);
    this.model.position.y = this.hop + bounce * 0.07;
    this.shadow.scale.setScalar(1 - this.hop * 0.5);

    for (const [bone, q] of this.grip) bone.quaternion.copy(q);
    this.root.updateMatrixWorld(true);
    if (this.reaction) return;
    this.stance(dt, sw);
    this.arms(dt, f);
  }

  /** bent knees with planted feet; deeper for low shots */
  private stance(dt: number, sw: Swing | null) {
    const low = sw && sw.contact.y < 1.1 ? (1.1 - sw.contact.y) * 0.38 : 0;
    // lunge toward low or distant shuttles; a dive goes all the way down
    const wide = sw && !sw.done && sw.t < sw.contactT + 0.22 && (sw.dive || sw.contact.y < 1.25);
    if (wide) this.lungeAt.set(sw.contact.x, 0, sw.contact.z);
    this.lunge += ((wide ? (sw.dive ? 1 : 0.55) : 0) - this.lunge) * (1 - Math.exp(-dt * (wide ? 22 : 7)));
    this.crouch += (0.11 * (1 - this.moveW) + low + this.lunge * 0.36 - this.crouch) * (1 - Math.exp(-dt * 14));
    const feet = (['l', 'r'] as const).map((s) => {
      const p = this.bones[`foot_${s}`].getWorldPosition(V());
      const q = this.bones[`foot_${s}`].getWorldQuaternion(new THREE.Quaternion());
      const spread = (s === 'l' ? 1 : -1) * 0.07 * (1 - this.moveW) * this.facing;
      p.x += spread;
      // the racket-side foot reaches out toward the shuttle
      if (s === 'r' && this.lunge > 0.01) {
        const to = this.lungeAt.clone().sub(this.root.position).setY(0);
        p.addScaledVector(to.normalize(), this.lunge * 0.62);
        p.y += Math.sin(this.lunge * Math.PI) * 0.06;
      }
      return { s, p, q };
    });
    const pelvis = this.bones.pelvis;
    const p = pelvis.getWorldPosition(V());
    p.y -= this.crouch;
    pelvis.position.copy(pelvis.parent!.worldToLocal(p));
    pelvis.updateMatrixWorld(true);
    const forward = V().set(0, 0, this.facing);
    for (const foot of feet) {
      const b = (n: string) => this.bones[`${n}_${foot.s}`];
      twoBoneIK(b('thigh'), b('calf'), b('foot'), foot.p, forward);
      const parent = b('foot').parent!.getWorldQuaternion(new THREE.Quaternion());
      b('foot').quaternion.copy(parent.invert().multiply(foot.q));
      b('foot').updateMatrixWorld(true);
    }
  }

  /** character space (x = its left, z = forward) to world direction */
  private dir(x: number, y: number, z: number) {
    return V().set(x * this.facing, y, z * this.facing);
  }

  private arms(dt: number, f: Frame) {
    const sw = f.swing;
    const spine = this.bones.spine_02;
    const local = (v: THREE.Vector3) => this.dir(v.x, v.y, v.z);

    // spine first: the shoulder position depends on it
    let keys: Key[] | null = null;
    if (sw) {
      const under = sw.contact.y < 1.4;
      const c = sw.contactT;
      keys = [
        { t: 0, pose: this.from },
        { t: c * 0.55, pose: pose(under ? [-0.34, -0.24, -0.22] : [-0.24, 0.14, -0.24],
          under ? [-0.5, -0.3, -0.8] : [0.2, -0.35, -0.9], -0.65, under ? 0.15 : -0.12) },
        { t: c, pose: pose([0, 0, 0.4], [0, 1, 0], 0, under ? 0.36 : 0.06) },
        { t: c + 0.17, pose: pose(under ? [0.3, 0.05, 0.32] : [0.4, -0.4, 0.27],
          under ? [0.5, 0.8, 0.2] : [0.55, -0.75, 0.2], 0.5, under ? 0.2 : 0.24) },
        { t: c + 0.45, pose: READY() },
      ];
    }
    const spineAt = keys ? sample(keys, sw!.t) : null;
    const relax = 1 - Math.exp(-dt * 8);
    this.pose.twist = spineAt ? spineAt.twist : this.pose.twist + (READY().twist - this.pose.twist) * relax;
    const rush = clamp01((Math.hypot(f.vx, f.vz) - 5.2) / 4, 0, 1);
    this.pose.lean = spineAt ? spineAt.lean : this.pose.lean + (READY().lean - this.pose.lean) * relax;
    const forward = V().set(0, 0, this.facing), up = V().set(0, 1, 0);
    aimBone(spine, forward, forward.clone().applyAxisAngle(up, this.pose.twist));
    aimBone(spine, up, up.clone().applyAxisAngle(V().set(this.facing, 0, 0), this.pose.lean + this.lunge * 0.42 + rush * 0.3 * Math.sign(f.vz * this.facing)));

    const shoulder = this.bones.upperarm_r.getWorldPosition(V());
    if (keys) {
      // the contact key is solved from where the shoulder is now
      const contact = V().set(sw!.contact.x, sw!.contact.y, sw!.contact.z);
      const reach = contact.clone().sub(shoulder);
      const d = reach.length();
      const hit = reach.normalize().multiplyScalar(THREE.MathUtils.clamp(d - RACKET_REACH, 0.14, ARM_REACH));
      const axis = contact.sub(shoulder).sub(hit).normalize();
      const k = keys[2].pose;
      k.hand.set(hit.x * this.facing, hit.y, hit.z * this.facing);
      k.axis.set(axis.x * this.facing, axis.y, axis.z * this.facing);
      const s = sample(keys, sw!.t);
      this.pose.hand.copy(s.hand);
      this.pose.axis.copy(s.axis);
    } else {
      const rest = READY();
      this.pose.hand.lerp(rest.hand, relax);
      this.pose.axis.lerp(rest.axis, relax).normalize();
    }

    const [u, l, e] = ARM_R.map((n) => this.bones[n]);
    const hand = shoulder.add(local(this.pose.hand));
    twoBoneIK(u, l, e, hand, this.dir(-0.85, -0.5, -0.25));
    aimRacket(e, this.racket, local(this.pose.axis).normalize(), this.dir(0, 0, 1));

    // off hand: points at the incoming shuttle during the wind up
    const s = this.bones.upperarm_l.getWorldPosition(V());
    const guard = s.clone().add(this.dir(0.14, -0.28, 0.24));
    if (sw) {
      const phase = sw.t / sw.contactT;
      const w = ease(clamp01(phase / 0.45, 0, 1)) * (1 - ease(clamp01((phase - 0.6) / 0.7, 0, 1)));
      const contact = V().set(sw.contact.x, sw.contact.y, sw.contact.z);
      guard.lerp(s.clone().addScaledVector(contact.sub(s).normalize(), 0.48), w);
    }
    twoBoneIK(this.bones.upperarm_l, this.bones.lowerarm_l, this.bones.hand_l, guard,
      this.dir(0.8, -0.6, -0.2), 1 - this.moveW * 0.6);

    if (f.lookAt) {
      const head = this.bones.Head;
      const ahead = this.dir(0, 0, 1);
      const to = f.lookAt.clone().sub(head.getWorldPosition(V())).normalize();
      // fade out toward the limit of the neck instead of popping
      aimBone(head, ahead, to, 0.55 * clamp01((to.dot(ahead) - 0.2) / 0.4, 0, 1));
    }
  }

  /** world position of the string-bed centre, used by tests */
  sweetSpot(out = V()) {
    this.racket.updateWorldMatrix(true, false);
    return out.set(0, RACKET_REACH - 0.02, 0).applyMatrix4(this.racket.matrixWorld);
  }
}

interface Pose { hand: THREE.Vector3; axis: THREE.Vector3; twist: number; lean: number }
interface Key { t: number; pose: Pose }

/** hand offset from the shoulder and racket direction, in character space */
function pose(hand: number[], axis: number[], twist: number, lean: number): Pose {
  return { hand: V().fromArray(hand), axis: V().fromArray(axis).normalize(), twist, lean };
}
const READY = () => pose([-0.08, -0.3, 0.3], [0.15, 0.75, 0.65], 0.05, 0.1);
const clonePose = (p: Pose): Pose => ({ hand: p.hand.clone(), axis: p.axis.clone(), twist: p.twist, lean: p.lean });

/** Catmull-Rom through the keys, so speed carries through contact instead of stopping. */
function sample(keys: Key[], t: number): Pose {
  let i = 0;
  while (i < keys.length - 2 && t > keys[i + 1].t) i++;
  const a = keys[i], b = keys[i + 1];
  const h = b.t - a.t;
  const u = clamp01((t - a.t) / h, 0, 1), u2 = u * u, u3 = u2 * u;
  const w = [2 * u3 - 3 * u2 + 1, u3 - 2 * u2 + u, -2 * u3 + 3 * u2, u3 - u2];
  const curve = (get: (p: Pose) => number) => {
    const slope = (k: number) =>
      k === 0 || k === keys.length - 1 ? 0 : (get(keys[k + 1].pose) - get(keys[k - 1].pose)) / (keys[k + 1].t - keys[k - 1].t);
    return w[0] * get(a.pose) + w[1] * h * slope(i) + w[2] * get(b.pose) + w[3] * h * slope(i + 1);
  };
  const out: Pose = {
    hand: V().set(curve((p) => p.hand.x), curve((p) => p.hand.y), curve((p) => p.hand.z)),
    axis: V().set(curve((p) => p.axis.x), curve((p) => p.axis.y), curve((p) => p.axis.z)).normalize(),
    twist: curve((p) => p.twist),
    lean: curve((p) => p.lean),
  };
  return out;
}

/** Turn the wrist so the racket points along `axis` with its strings facing `face`. */
function aimRacket(hand: THREE.Object3D, racket: THREE.Object3D, axis: THREE.Vector3, face: THREE.Vector3) {
  racket.updateWorldMatrix(true, false);
  const q = racket.getWorldQuaternion(new THREE.Quaternion());
  aimBone(hand, V().set(0, 1, 0).applyQuaternion(q), axis);
  racket.updateWorldMatrix(true, false);
  racket.getWorldQuaternion(q);
  const now = V().set(0, 0, 1).applyQuaternion(q);
  const want = face.clone().addScaledVector(axis, -face.dot(axis));
  if (want.lengthSq() < 0.01) return;
  want.normalize();
  now.addScaledVector(axis, -now.dot(axis)).normalize();
  if (now.dot(want) < 0) want.negate();
  aimBone(hand, now, want, 0.8);
}
