import * as THREE from 'three/webgpu';

const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
const dir = new THREE.Vector3(), perp = new THREE.Vector3(), elbow = new THREE.Vector3();
const from = new THREE.Vector3(), to = new THREE.Vector3();
const delta = new THREE.Quaternion(), world = new THREE.Quaternion(), parent = new THREE.Quaternion();

/** Rotate `bone` so that the world direction `current` points along `desired`. */
export function aimBone(bone: THREE.Object3D, current: THREE.Vector3, desired: THREE.Vector3, weight = 1) {
  delta.setFromUnitVectors(from.copy(current).normalize(), to.copy(desired).normalize());
  if (weight < 1) delta.slerp(world.identity(), 1 - weight);
  bone.getWorldQuaternion(world);
  bone.parent!.getWorldQuaternion(parent);
  bone.quaternion.copy(parent.invert()).multiply(delta.multiply(world));
  bone.updateMatrixWorld(true);
}

/** Analytic two-bone IK in world space. `pole` is the direction the joint should bend toward. */
export function twoBoneIK(
  upper: THREE.Object3D, lower: THREE.Object3D, end: THREE.Object3D,
  target: THREE.Vector3, pole: THREE.Vector3, weight = 1,
) {
  if (weight <= 0.001) return;
  upper.getWorldPosition(a);
  lower.getWorldPosition(b);
  end.getWorldPosition(c);
  const l1 = a.distanceTo(b), l2 = b.distanceTo(c);
  const goal = c.clone().lerp(target, weight);
  dir.subVectors(goal, a);
  const d = THREE.MathUtils.clamp(dir.length(), Math.abs(l1 - l2) + 0.02, (l1 + l2) * 0.998);
  dir.normalize();
  perp.copy(pole).addScaledVector(dir, -pole.dot(dir));
  if (perp.lengthSq() < 1e-6) perp.set(0, 0, 1).addScaledVector(dir, -dir.z);
  perp.normalize();
  const cos = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
  elbow.copy(a).addScaledVector(dir, l1 * cos).addScaledVector(perp, l1 * Math.sqrt(1 - cos * cos));
  aimBone(upper, b.sub(a), elbow.sub(a));
  lower.getWorldPosition(b);
  end.getWorldPosition(c);
  goal.copy(a).addScaledVector(dir, d);
  aimBone(lower, c.sub(b), goal.sub(b));
}
