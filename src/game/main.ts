import * as THREE from 'three/webgpu';
import '../style.css';
import { createBot } from '../core/bot';
import { createMatch, intercept, Match, RULES, step, timeToIdeal } from '../core/match';
import { DT } from '../core/physics';
import { Duelist, loadAssets } from '../anim/duelist';
import { inkPipeline } from '../render/ink';
import { buildStage } from '../render/stage';
import { createFx } from '../render/fx';
import { createAudio } from './audio';
import { createInput } from './input';

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const params = new URLSearchParams(location.search);
const auto = params.has('auto');

async function boot() {
  const renderer = new THREE.WebGPURenderer({ canvas: $<HTMLCanvasElement>('view'), antialias: false, forceWebGL: params.has('webgl') });
  await renderer.init();
  const scene = new THREE.Scene(), fxScene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(46, 1, 0.3, 200);
  const stage = buildStage(scene);
  const fx = createFx(scene, fxScene);
  const assets = await loadAssets();
  const duelists = [new Duelist(assets.hero, assets.clips, -1), new Duelist(assets.rival, assets.clips, 1)];
  scene.add(duelists[0].root, duelists[1].root);
  const pipeline = inkPipeline(renderer, scene, fxScene, camera);
  const ring = new THREE.Mesh(new THREE.RingGeometry(0.26, 0.34, 40, 1, 0.3, Math.PI * 1.85),
    new THREE.MeshBasicNodeMaterial({ color: 0x1b1712, transparent: true, opacity: 0.75, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2;
  ring.layers.set(1);
  scene.add(ring);
  // closes onto the landing circle and turns red when it is time to press
  const timer = new THREE.Mesh(new THREE.RingGeometry(0.94, 1, 56), new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false }));
  timer.rotation.x = -Math.PI / 2;
  timer.layers.set(1);
  scene.add(timer);
  const audio = createAudio();
  const input = createInput($('stick'), () => audio.unlock());

  let dpr = Math.min(devicePixelRatio, 1.6);
  const resize = () => {
    renderer.setPixelRatio(dpr);
    renderer.setSize(innerWidth, innerHeight, false);
    camera.aspect = innerWidth / innerHeight;
    // keep the court width visible on tall screens
    const half = Math.tan(THREE.MathUtils.degToRad(46 / 2));
    camera.fov = camera.aspect >= 1.5 ? 46 : THREE.MathUtils.radToDeg(2 * Math.atan((half * 1.5) / Math.max(camera.aspect, 0.55)));
    camera.updateProjectionMatrix();
  };
  addEventListener('resize', resize);
  resize();

  let match: Match = createMatch(Number(params.get('seed')) || (Date.now() % 100000));
  let bots = [createBot(0), createBot(1)];
  let running = auto;
  let paused = false;
  let shake = 0, hitStop = 0, punch = 0;
  const camPos = new THREE.Vector3(1.05, 3.0, 8.2), camLook = new THREE.Vector3(0, 0.75, -1.6);
  const shuttle = new THREE.Vector3();
  const stats = { frames: 0, hits: 0, points: 0, maxRacketGap: 0, gaps: [] as number[] };

  const banner = (text: string, ms = 1100) => {
    const el = $('banner');
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth;
    el.style.setProperty('--ms', `${ms}ms`);
    el.classList.add('show');
  };
  const hud = () => {
    $('you').textContent = String(match.score[0]);
    $('them').textContent = String(match.score[1]);
  };

  function start() {
    match = createMatch(Date.now() % 100000);
    bots = [createBot(0), createBot(1)];
    duelists.forEach((d) => d.reset());
    input.clear();
    running = true;
    paused = false;
    $('menu').hidden = true;
    hud();
    audio.unlock();
    audio.drum();
  }
  $('play').addEventListener('click', start);
  $('mute').addEventListener('click', () => { $('mute').textContent = audio.toggle() ? 'Sound off' : 'Sound on'; });
  addEventListener('keydown', (e) => {
    if (e.code === 'Escape' && running && match.phase !== 'over') { paused = !paused; banner(paused ? 'PAUSED' : 'DUEL', paused ? 3600000 : 600); }
    if (e.code === 'Enter' && $('menu').hidden === false) start();
  });

  function drain() {
    for (const e of match.events.splice(0)) {
      if (e.type === 'hit') {
        stats.hits++;
        const power = e.shot === 'smash' ? 1 : e.shot === 'clear' ? 0.45 : 0.15;
        audio.hit(power);
        fx.impact(e.pos, power);
        if (e.shot === 'smash') { hitStop = e.grade === 'perfect' ? 0.11 : 0.075; shake = 0.14; punch = 1; banner('SMASH', 500); }
        else if (e.grade === 'perfect') { hitStop = 0.045; punch = 0.6; }
        duelists[1 - e.side].splitStep();
        if (!auto && e.side === 0 && match.hits > 1) {
          const el = $('grade');
          el.textContent = e.dive ? 'DIVING SAVE' : e.grade === 'perfect' ? 'PERFECT' : e.grade === 'late' ? 'LATE' : 'GOOD';
          el.className = e.grade;
          void el.offsetWidth;
          el.classList.add('show');
        }
        // the pose updates after this step, so measure the gap on the next render
        pending.push({ side: e.side, pos: new THREE.Vector3(e.pos.x, e.pos.y, e.pos.z) });
      } else if (e.type === 'dash') {
        audio.whiff();
        const p = match.players[e.side];
        fx.impact({ x: p.x, y: 0.1, z: p.z }, 0.1);
      } else if (e.type === 'whiff') {
        audio.whiff();
      } else if (e.type === 'net') {
        audio.net();
        stage.ripple(e.pos.x, e.pos.y);
      } else if (e.type === 'end') {
        stats.points++;
        audio.land();
        fx.impact(e.pos, 0.35);
        duelists[1 - e.loser].react('Celebration');
        const why = e.reason === 'out' ? 'OUT' : 'POINT';
        banner(auto ? why : `${why} · ${e.loser === 1 ? 'yours' : 'theirs'}`, 1200);
        hud();
      } else if (e.type === 'point') {
        const veil = $('veil');
        veil.classList.remove('go');
        void veil.offsetWidth;
        veil.classList.add('go');
        duelists.forEach((d) => d.reset());
        hud();
        if (!auto && e.server === 0) banner('Your serve', 900);
      } else if (e.type === 'over') {
        $('result').textContent = e.winner === 0 ? 'You won the duel.' : 'Your rival won the duel.';
        $('play').textContent = 'Duel again';
        $('menu').hidden = false;
        running = false;
      }
    }
  }
  const pending: { side: number; pos: THREE.Vector3 }[] = [];

  let scale_ = 1;
  function render(dt: number) {
    const s = match.shuttle;
    shuttle.set(s.p.x, s.p.y, s.p.z);
    duelists.forEach((d, i) => {
      const p = match.players[i];
      d.update(dt, { x: p.x, z: p.z, vx: p.vx, vz: p.vz, swing: p.swing, lookAt: match.phase === 'rally' ? shuttle : null });
    });
    fx.updateShuttle(s.p, s.v, dt, match.phase === 'rally');
    fx.update(dt);
    // brush circle where the incoming shuttle will land
    const coming = auto ? null : intercept(match, 0);
    ring.visible = !!coming;
    if (coming) ring.position.set(coming.land.x, 0.02, coming.land.z);
    const lead = coming && !match.players[0].swing ? timeToIdeal(match, 0) : -1;
    timer.visible = lead >= 0 && lead < 1.1;
    if (timer.visible) {
      const now_ = lead >= RULES.perfect[0] && lead <= RULES.perfect[1];
      timer.position.set(coming!.land.x, 0.025, coming!.land.z);
      timer.scale.setScalar(0.34 + Math.max(0, lead - RULES.perfect[0]) * 1.4);
      const mat = timer.material as THREE.MeshBasicNodeMaterial;
      mat.color.setHex(now_ ? 0xc4210f : 0x1b1712);
      mat.opacity = now_ ? 1 : 0.55;
    }
    stage.update(dt);

    const me = match.players[0];
    const tall = camera.aspect < 1;
    const rally = match.phase === 'rally';
    const lift = rally ? THREE.MathUtils.clamp(s.p.y - 2.4, 0, 4) : 0;
    const wantPos = new THREE.Vector3(me.x * 0.66 + (tall ? 0.45 : 1.05), 2.95 + (tall ? 0.8 : 0) + lift * 0.2, me.z + 4.4 + lift * 0.18);
    const wantLook = new THREE.Vector3(me.x * 0.25 + (rally ? s.p.x * 0.28 : 0), 0.8 + lift * 0.45, rally ? -1.6 + s.p.z * 0.14 : -1.6);
    const k = 1 - Math.exp(-dt / Math.max(scale_, 0.3) * 5.5);
    camPos.lerp(wantPos, k);
    camLook.lerp(wantLook, k);
    camera.position.copy(camPos);
    if (shake > 0.002) {
      camera.position.x += (Math.random() - 0.5) * shake;
      camera.position.y += (Math.random() - 0.5) * shake;
      shake *= Math.exp(-dt * 6);
    }
    punch *= Math.exp(-dt * 7);
    camera.zoom = 1 + punch * 0.11;
    camera.updateProjectionMatrix();
    camera.lookAt(camLook);

    for (const h of pending.splice(0)) {
      const gap = duelists[h.side].sweetSpot().distanceTo(h.pos);
      stats.maxRacketGap = Math.max(stats.maxRacketGap, gap);
      stats.gaps.push(gap);
    }

    const incoming = match.phase === 'rally' && match.lastHitter === 1;
    $('incoming').classList.toggle('on', incoming);
    pipeline.render();
    stats.frames++;
  }

  let last = performance.now(), acc = 0, slowFrames = 0;
  renderer.setAnimationLoop((now: number) => {
    const real = Math.min((now - last) / 1000, 0.1);
    last = now;
    // drop resolution on machines that cannot keep up
    slowFrames = real > 0.024 && real < 0.1 ? slowFrames + 1 : Math.max(0, slowFrames - 1);
    if (slowFrames > 90 && dpr > 0.75) { dpr = Math.max(0.75, dpr - 0.25); slowFrames = 0; resize(); }
    if (document.hidden || paused) return;

    let scale = 1;
    if (hitStop > 0) { hitStop -= real; scale = 0.05; }
    const dt = real * scale;
    scale_ = scale;

    if (running) {
      acc += dt;
      while (acc >= DT) {
        acc -= DT;
        const mine = auto ? bots[0](match) : input.read();
        step(match, [mine, bots[1](match)]);
        drain();
      }
    }
    render(dt);
  });

  $('loading').hidden = true;
  $('menu').hidden = auto;
  drain();
  hud();
  Object.assign(window, {
    __game: {
      stats, renderer, camera, duelists,
      get match() { return match; },
      backend: (renderer.backend as unknown as { isWebGPUBackend?: boolean }).isWebGPUBackend ? 'webgpu' : 'webgl2',
    },
  });
}

boot().catch((err) => {
  console.error(err);
  $('loading').hidden = false;
  $('loading').textContent = 'This browser could not start the game. Try a recent Chrome, Safari or Firefox.';
});
