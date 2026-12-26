import * as THREE from 'three/webgpu';
import { blobTexture, canvasTexture, inkMaterial } from './ink';

interface Puff {
  sprite: THREE.Sprite;
  age: number; life: number; size: number; grow: number; opacity: number;
  v: THREE.Vector3; drag: number; gravity: number; spin: number;
}

export function createFx(scene: THREE.Scene, fx: THREE.Scene) {
  const textures = { ink: blobTexture('24,20,18', 53) };
  const make = (): Puff => {
    const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures.ink, transparent: true, depthWrite: false }));
    sprite.visible = false;
    fx.add(sprite);
    return { sprite, age: 0, life: 0, size: 1, grow: 0, opacity: 1, v: new THREE.Vector3(), drag: 1, gravity: 0, spin: 0 };
  };
  const pool = Array.from({ length: 260 }, make);
  let next = 0;

  function puff(map: THREE.Texture, pos: THREE.Vector3, o: Partial<Puff>) {
    const p = pool[(next = (next + 1) % pool.length)];
    Object.assign(p, { age: 0, life: 1, size: 0.3, grow: 0.5, opacity: 0.8, drag: 1, gravity: 0, spin: 0 }, o);
    const mat = p.sprite.material as THREE.SpriteMaterial;
    mat.map = map;
    mat.rotation = Math.random() * 6.3;
    p.sprite.position.copy(pos);
    p.sprite.visible = true;
  }

  // shuttlecock: cork leading, a dark band, sixteen overlapping white feathers
  const shuttle = new THREE.Group();
  const corkMat = inkMaterial(1, { tint: 0xd9b98a, haze: 0 });
  const cork = new THREE.Group();
  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.085, 28, 16, 0, Math.PI * 2, 0, Math.PI / 2), corkMat);
  nose.rotation.x = Math.PI / 2;
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.04, 28), corkMat);
  collar.rotation.x = Math.PI / 2;
  collar.position.z = -0.02;
  const band = new THREE.Mesh(new THREE.TorusGeometry(0.086, 0.008, 8, 32), inkMaterial(1, { tint: 0x1d5c3a, haze: 0 }));
  band.position.z = -0.025;
  cork.add(nose, collar, band);
  cork.position.z = 0.13;
  shuttle.add(cork);

  const featherMap = canvasTexture(128, 384, (g) => {
    g.fillStyle = '#e8e0d2';
    g.beginPath();
    g.moveTo(58, 384);
    g.bezierCurveTo(50, 260, 6, 190, 12, 80);
    g.bezierCurveTo(20, -18, 108, -18, 116, 80);
    g.bezierCurveTo(122, 190, 78, 260, 70, 384);
    g.fill();
    g.globalCompositeOperation = 'source-atop';
    const shade = g.createLinearGradient(0, 0, 0, 384);
    shade.addColorStop(0, 'rgba(255,255,255,0.9)');
    shade.addColorStop(1, 'rgba(150,142,128,0.35)');
    g.fillStyle = shade;
    g.fillRect(0, 0, 128, 384);
    g.strokeStyle = 'rgba(90,82,70,0.5)';
    g.lineWidth = 2;
    for (let y = 30; y < 250; y += 15) {
      g.beginPath();
      g.moveTo(64, y + 40);
      g.lineTo(6, y);
      g.moveTo(64, y + 40);
      g.lineTo(122, y);
      g.stroke();
    }
    g.fillStyle = '#5a5044';
    g.fillRect(61, 20, 6, 364);
  });
  const featherMat = new THREE.MeshBasicNodeMaterial({ map: featherMap, alphaTest: 0.4, side: THREE.DoubleSide });
  const featherGeo = new THREE.PlaneGeometry(0.085, 0.27);
  featherGeo.translate(0, 0.135, 0);
  for (let i = 0; i < 16; i++) {
    const quill = new THREE.Group();
    const vane = new THREE.Mesh(featherGeo, featherMat);
    // local +y runs from the cork back and outward
    vane.rotation.x = -Math.PI / 2 + 0.36;
    vane.rotation.y = 0.16;
    vane.position.set(0, 0.066, 0.09);
    quill.add(vane);
    quill.rotation.z = (i / 16) * Math.PI * 2;
    shuttle.add(quill);
  }
  for (const [z, r] of [[0.03, 0.092], [-0.05, 0.12]]) {
    const thread = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0045, 6, 40), inkMaterial(0.9, { haze: 0 }));
    thread.position.z = z;
    shuttle.add(thread);
  }
  shuttle.scale.setScalar(1.25);
  scene.add(shuttle);

  const tail = new THREE.Vector3(), dir = new THREE.Vector3(), forward = new THREE.Vector3(0, 0, 1);
  const last = new THREE.Vector3();
  let emit = 0;

  return {
    updateShuttle(pos: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }, dt: number, flying: boolean) {
      shuttle.position.set(pos.x, pos.y, pos.z);
      // cork leads the flight; at rest it hangs cork down
      if (Math.hypot(v.x, v.y, v.z) > 0.5) dir.set(v.x, v.y, v.z).normalize();
      else dir.set(0, -1, 0);
      shuttle.quaternion.setFromUnitVectors(forward, dir);
      // a faint ink streak, so the flight reads against the deck
      tail.copy(shuttle.position).addScaledVector(dir, -0.32);
      emit = flying ? emit + dt * 45 : 0;
      for (; emit >= 1; emit--)
        if (last.distanceTo(tail) < 3)
          puff(textures.ink, last.clone().lerp(tail, Math.random()), { life: 0.22, size: 0.07, grow: 0.05, opacity: 0.3 });
      last.copy(tail);
    },

    impact(pos: { x: number; y: number; z: number }, power: number) {
      const at = new THREE.Vector3(pos.x, pos.y, pos.z);
      for (let i = 0; i < 7 + power * 14; i++) {
        const d = new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize();
        puff(textures.ink, at, { life: 0.28, size: 0.08, grow: 0.3, opacity: 0.85, drag: 7, v: d.multiplyScalar(3 + power * 5) });
      }
    },

    update(dt: number) {
      for (const p of pool) {
        if (!p.sprite.visible) continue;
        p.age += dt;
        if (p.age >= p.life) { p.sprite.visible = false; continue; }
        p.v.multiplyScalar(Math.exp(-p.drag * dt));
        p.v.y -= p.gravity * dt;
        p.sprite.position.addScaledVector(p.v, dt);
        if (p.sprite.position.y < 0.05) p.sprite.position.y = 0.05;
        const t = p.age / p.life;
        p.sprite.scale.setScalar(Math.max(0.01, p.size + p.grow * p.age));
        (p.sprite.material as THREE.SpriteMaterial).opacity = p.opacity * (1 - t * t) * Math.min(1, t * 12 + 0.3);
      }
    },
  };
}
