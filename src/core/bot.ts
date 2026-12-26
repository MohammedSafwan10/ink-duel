import { Body, COURT, DT, integrate } from './physics';
import { Input, Match, RULES, Shot, Side, sign } from './match';

export interface Skill { reaction: number; error: number; speed: number }
export const SKILL: Skill = { reaction: 0.26, error: 0.45, speed: 0.86 };

export function createBot(side: Side, skill: Skill = SKILL) {
  let seenHits = -1;
  let wait = 0;
  let goal = { x: 0, z: sign(side) * 3.4 };
  let shot: Shot = 'clear';
  let aim = { mx: 0, mz: 0 };
  let leave = false;

  function plan(m: Match) {
    const s = sign(side);
    const b: Body = { p: { ...m.shuttle.p }, v: { ...m.shuttle.v } };
    let hit: { x: number; y: number; z: number } | null = null;
    for (let i = 0; i < 600 && b.p.y > 0.08; i++) {
      integrate(b, DT);
      // remember the latest comfortable point on the way down
      if (b.p.z * s > 0.3 && b.v.y < 0 && b.p.y < 2.5 && !hit) hit = { ...b.p };
    }
    const out = Math.abs(b.p.x) > COURT.halfWidth + 0.15 || Math.abs(b.p.z) > COURT.halfLength + 0.15;
    leave = out && m.rng() > 0.12;
    const at = hit ?? b.p;
    goal = {
      x: at.x - s * RULES.stance * 0.7 + (m.rng() - 0.5) * skill.error,
      z: s * Math.max(0.6, at.z * s + RULES.stance * 0.7) + (m.rng() - 0.5) * skill.error,
    };
    const r = m.rng();
    shot = r < 0.34 ? 'smash' : r < 0.55 ? 'drop' : 'clear';
    const foe = m.players[1 - side];
    aim = { mx: (foe.x > 0 ? -1 : 1) * (0.35 + m.rng() * 0.55), mz: (m.rng() - 0.5) * 0.8 };
  }

  return function think(m: Match): Input {
    const me = m.players[side], s = sign(side);
    const input: Input = { mx: 0, mz: 0, shot: null };
    if (m.phase === 'serve') {
      seenHits = -1;
      if (m.server === side && m.timer > 1.1 && !me.swing) input.shot = 'clear';
      return input;
    }
    if (m.phase !== 'rally') return input;
    const mine = m.lastHitter !== side;
    if (m.hits !== seenHits) {
      seenHits = m.hits;
      wait = mine ? skill.reaction : 0;
      if (mine) plan(m);
      else goal = { x: 0, z: s * 3.4 };
    }
    if ((wait -= DT) > 0) return input;
    const dx = goal.x - me.x, dz = goal.z - me.z;
    const d = Math.hypot(dx, dz);
    input.dash = mine && d > 2.2;
    if (d > 0.08) {
      const k = skill.speed * Math.min(1, d * 3);
      input.mx = (dx / d) * k;
      input.mz = (dz / d) * k;
    }
    if (mine && !me.swing && !me.buffered && !leave) {
      const b: Body = { p: { ...m.shuttle.p }, v: { ...m.shuttle.v } };
      for (let i = 0; i < 20; i++) integrate(b, DT);
      const reach = Math.hypot(b.p.x - me.x, b.p.z - me.z);
      const comfy = reach < RULES.reachXZ * 0.85 && b.p.y < 2.75 && b.p.y > 0.35;
      const desperate = b.p.y < 1.1 && reach < RULES.diveReach;
      if (b.p.z * s > 0.25 && (comfy || desperate)) {
        input.shot = shot;
        input.mx = aim.mx;
        input.mz = aim.mz;
      }
    }
    // keep aiming while the swing is on its way to contact
    if (me.swing && !me.swing.hit) { input.mx = aim.mx; input.mz = aim.mz; }
    return input;
  };
}
