import * as THREE from 'three/webgpu';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import '../style.css';
import { Duelist, loadAssets } from '../anim/duelist';
import { inkMaterial, inkPipeline, PAPER } from '../render/ink';
import type { Swing } from '../core/match';

const $ = (id: string) => document.getElementById(id)!;
const params = new URLSearchParams(location.search);

/** contact points relative to the player: [right of body, height, in front] */
const SWINGS: Record<string, [number, number, number]> = {
  Overhead: [0.45, 2.35, 0.45], Jump: [0.4, 2.9, 0.4], Side: [0.85, 1.5, 0.45], Low: [0.65, 0.45, 0.6], Serve: [0.45, 1.15, 0.55],
};

async function boot() {
  const renderer = new THREE.WebGPURenderer({ canvas: $('view') as HTMLCanvasElement, forceWebGL: params.has('webgl') });
  await renderer.init();
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene(), fx = new THREE.Scene();
  scene.background = new THREE.Color(PAPER);
  const floor = new THREE.Mesh(new THREE.CircleGeometry(3, 64), inkMaterial(0.9, { haze: 0 }));
  floor.rotation.x = -Math.PI / 2;
  scene.add(floor);
  const camera = new THREE.PerspectiveCamera(36, 1, 0.3, 100);
  camera.position.set(1.6, 1.7, 4.2);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.target.set(0, 1.05, 0);
  const assets = await loadAssets();
  const duelists = [new Duelist(assets.hero, assets.clips, 1), new Duelist(assets.rival, assets.clips, 1)];
  const skeletons = duelists.map((d) => new THREE.SkeletonHelper(d.skeletonRoot));
  duelists.forEach((d, i) => scene.add(d.root, skeletons[i]));
  const marker = new THREE.Mesh(new THREE.SphereGeometry(0.06), inkMaterial(1, { tint: 0xc4210f, haze: 0 }));
  scene.add(marker);
  const pipeline = inkPipeline(renderer, scene, fx, camera);

  let current = 0, speed = 1, clip: string | null = null;
  let swingName: string | null = null, swing: Swing | null = null, frozen: number | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let spin = false;

  const select = (row: string, b: HTMLElement) => {
    $(row).querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  };
  const button = (row: string, label: string, run: (b: HTMLButtonElement) => void) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.addEventListener('click', () => run(b));
    $(row).append(b);
    return b;
  };

  function show(i: number) {
    current = i;
    duelists.forEach((d, k) => { d.root.visible = k === i; skeletons[k].visible = false; });
  }
  function play(name: string | null, swingKind: string | null) {
    clip = name;
    swingName = swingKind;
    swing = null;
    mixer?.stopAllAction();
    mixer = null;
    duelists[current].reset();
    if (name) {
      mixer = new THREE.AnimationMixer(duelists[current].skeletonRoot);
      mixer.clipAction(assets.clips.find((c) => c.name === name)!).play();
    }
  }

  ['Hero', 'Rival'].forEach((n, i) => {
    const b = button('who', n, (btn) => { show(i); play(clip, swingName); select('who', btn); });
    if (!i) b.setAttribute('aria-pressed', 'true');
  });
  button('clips', 'Ready stance', (b) => { play(null, null); select('clips', b); select('swings', b); });
  for (const c of assets.clips)
    button('clips', c.name.replace(/_Loop$/, '').replace(/_/g, ' '), (b) => { play(c.name, null); select('clips', b); select('swings', b); });
  for (const name of Object.keys(SWINGS))
    button('swings', name, (b) => { play(null, name); select('swings', b); select('clips', b); });
  button('views', 'Skeleton', (b) => {
    const on = b.getAttribute('aria-pressed') !== 'true';
    b.setAttribute('aria-pressed', String(on));
    skeletons[current].visible = on;
  });
  button('views', 'Turntable', (b) => { spin = !spin; b.setAttribute('aria-pressed', String(spin)); });
  button('views', 'Front', () => camera.position.set(0, 1.4, 4.4));
  button('views', 'Side', () => camera.position.set(4.4, 1.4, 0));
  button('views', 'Back', () => camera.position.set(0, 1.9, -4.4));
  ($('speed') as HTMLInputElement).addEventListener('input', (e) => { speed = Number((e.target as HTMLInputElement).value); });
  show(0);

  const resize = () => {
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  function tick(dt: number) {
    const d = duelists[current];
    marker.visible = !!swingName;
    if (swingName) {
      const [right, y, front] = SWINGS[swingName];
      // facing +z, so the character's right is -x
      const contact = { x: -right, y, z: front };
      marker.position.set(contact.x, contact.y, contact.z);
      if (!swing || swing.t > swing.contactT + 0.6) swing = { t: 0, contactT: 0.28, contact, shot: 'clear', hit: false, done: false, grade: 'good', dive: false };
      swing!.t = frozen !== null ? frozen * swing!.contactT : swing!.t + dt;
    }
    if (mixer) {
      mixer.update(dt);
      d.skeletonRoot.updateMatrixWorld(true);
    } else {
      const live = swing && swing.t <= swing.contactT + 0.3 ? swing : null;
      d.update(dt, { x: 0, z: 0, vx: 0, vz: 0, swing: live, lookAt: null });
    }
    if (spin) d.root.rotation.y += dt * 0.8;
  }

  let last = performance.now();
  renderer.setAnimationLoop((now: number) => {
    const dt = Math.min((now - last) / 1000, 0.05) * speed;
    last = now;
    controls.update();
    tick(dt);
    pipeline.render();
  });

  Object.assign(window, {
    __studio: {
      show, play, camera, controls,
      /** hold a swing at a fraction of its contact time and report racket-to-target distance */
      pose(name: string, phase: number) {
        play(null, name);
        frozen = phase;
        for (let i = 0; i < 90; i++) tick(1 / 60);
        return duelists[current].sweetSpot().distanceTo(marker.position);
      },
      release() { frozen = null; },
    },
  });
}

void boot();
