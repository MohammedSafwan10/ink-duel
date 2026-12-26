import { Body, COURT, DT, Vec3, integrate, solveShot } from './physics';

export type Shot = 'clear' | 'smash' | 'drop';
export interface Input { mx: number; mz: number; shot: Shot | null; assist?: boolean; dash?: boolean }
export type Grade = 'perfect' | 'good' | 'late';
export type Side = 0 | 1;

export const RULES = {
  winScore: 7,
  speed: 5,
  reachXZ: 1.35,
  /** low shuttles out of normal reach can still be dug out with a dive */
  diveReach: 2.3,
  diveRecover: 0.5,
  dashSpeed: 10,
  dashTime: 0.17,
  dashCooldown: 0.8,
  /** seconds before the ideal contact in which a press counts as perfect */
  perfect: [0.11, 0.27],
  maxContactY: 3.0,
  minContactY: 0.2,
  contactMin: 0.1,
  contactMax: 0.34,
  /** how long an early press is remembered */
  buffer: 0.45,
  /** horizontal offset between player and shuttle at contact, so the racket meets it */
  stance: 0.62,
};

export interface Swing {
  t: number;
  contactT: number;
  contact: Vec3;
  shot: Shot;
  hit: boolean;
  done: boolean;
  grade: Grade;
  dive: boolean;
}

export interface Player {
  x: number; z: number;
  vx: number; vz: number;
  swing: Swing | null;
  buffered: { shot: Shot; t: number; grade: Grade } | null;
  /** remaining dash burst, dash cooldown and dive recovery, in seconds */
  dash: number; cool: number; down: number;
}

export type Event =
  | { type: 'hit'; side: Side; shot: Shot; pos: Vec3; grade: Grade; dive: boolean }
  | { type: 'dash'; side: Side }
  | { type: 'whiff'; side: Side }
  | { type: 'net'; pos: Vec3 }
  | { type: 'end'; pos: Vec3; loser: Side; reason: 'landed' | 'out' }
  | { type: 'point'; server: Side }
  | { type: 'over'; winner: Side };

export interface Match {
  phase: 'serve' | 'rally' | 'dead' | 'over';
  timer: number;
  shuttle: Body;
  hits: number;
  lastHitter: Side;
  server: Side;
  score: [number, number];
  players: [Player, Player];
  events: Event[];
  rng: () => number;
}

/** side 0 stands at +z (camera side), side 1 at -z */
export const sign = (s: Side) => (s === 0 ? 1 : -1);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

export function seeded(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const newPlayer = (s: Side): Player => ({ x: 0, z: sign(s) * 3.6, vx: 0, vz: 0, swing: null, buffered: null, dash: 0, cool: 0, down: 0 });

export function createMatch(seed = 1): Match {
  const m: Match = {
    phase: 'serve', timer: 0, shuttle: { p: { x: 0, y: 1, z: 0 }, v: { x: 0, y: 0, z: 0 } },
    hits: 0, lastHitter: 0, server: 0, score: [0, 0],
    players: [newPlayer(0), newPlayer(1)], events: [], rng: seeded(seed),
  };
  startPoint(m);
  return m;
}

export function servePosition(m: Match): Vec3 {
  const p = m.players[m.server], s = sign(m.server);
  return { x: p.x + 0.45 * s, y: 1.15, z: p.z - s * 0.55 };
}

function startPoint(m: Match) {
  m.phase = 'serve';
  m.timer = 0;
  m.hits = 0;
  m.players = [newPlayer(0), newPlayer(1)];
  m.lastHitter = m.server;
  m.shuttle = { p: servePosition(m), v: { x: 0, y: 0, z: 0 } };
  m.events.push({ type: 'point', server: m.server });
}

/** Seconds until the shuttle is at its best height to be struck by `side`. */
export function timeToIdeal(m: Match, side: Side): number {
  const p = m.players[side], s = sign(side);
  const b: Body = { p: { ...m.shuttle.p }, v: { ...m.shuttle.v } };
  let near = Infinity, at = 0;
  for (let t = 0; t < 2.5 && b.p.y > RULES.minContactY; t += DT) {
    if (b.p.z * s > 0.25) {
      if (b.v.y < 0 && b.p.y <= 2.2) {
        // already past the ideal height: the closest approach is what counts
        if (t > 0) return t;
      }
      const d = Math.hypot(b.p.x - p.x, b.p.z - p.z, (b.p.y - 1.8) * 0.5);
      if (d < near) { near = d; at = t; }
    }
    integrate(b);
  }
  return at;
}

export function gradeFor(lead: number): Grade {
  if (lead < RULES.perfect[0]) return 'late';
  return lead <= RULES.perfect[1] ? 'perfect' : 'good';
}

/** Where and when the shuttle can next be struck by `side`, if within the swing window. */
function findContact(m: Match, side: Side): { t: number; pos: Vec3; dive: boolean } | null {
  const p = m.players[side];
  const b: Body = { p: { ...m.shuttle.p }, v: { ...m.shuttle.v } };
  let best: { t: number; pos: Vec3; score: number } | null = null;
  let low: { t: number; pos: Vec3; d: number } | null = null;
  for (let t = DT; t <= RULES.contactMax; t += DT) {
    integrate(b);
    if (b.p.y < RULES.minContactY) break;
    if (t < RULES.contactMin) continue;
    if (b.p.z * sign(side) < 0.25 || b.p.y > RULES.maxContactY) continue;
    const d = Math.hypot(b.p.x - p.x, b.p.z - p.z);
    if (t >= 0.18 && b.p.y < 1.35 && d <= RULES.diveReach && (!low || d < low.d)) low = { t, pos: { ...b.p }, d };
    if (d > RULES.reachXZ) continue;
    const score = d * 0.5 + Math.abs(t - 0.14) * 4 + Math.abs(b.p.y - 2.1) * 0.15;
    if (!best || score < best.score) best = { t, pos: { ...b.p }, score };
  }
  if (best) return { t: best.t, pos: best.pos, dive: false };
  // only dive once the shuttle is about to be lost
  return low && m.shuttle.v.y < 0 && m.shuttle.p.y < 1.9 ? { t: low.t, pos: low.pos, dive: true } : null;
}

function startSwing(m: Match, side: Side, shot: Shot, grade: Grade): boolean {
  const p = m.players[side];
  const s = sign(side);
  if (m.phase === 'serve') {
    if (side !== m.server) return false;
    p.swing = { t: 0, contactT: 0.16, contact: servePosition(m), shot: 'clear', hit: false, done: false, grade: 'good', dive: false };
    return true;
  }
  if (m.phase !== 'rally' || m.lastHitter === side) return false;
  const c = findContact(m, side);
  if (!c) return false;
  const actual: Shot = c.dive || (shot === 'smash' && c.pos.y < 1.9) ? 'clear' : shot;
  p.swing = { t: 0, contactT: c.t, contact: c.pos, shot: actual, hit: false, done: false, grade: c.dive ? 'late' : grade, dive: c.dive };
  if (c.dive) p.down = c.t + RULES.diveRecover;
  p.dash = 0;
  return true;
}

function whiff(m: Match, side: Side, shot: Shot) {
  const p = m.players[side], s = sign(side);
  m.players[side].swing = {
    t: 0, contactT: 0.14, contact: { x: p.x + 0.55 * s, y: shot === 'smash' ? 2.3 : 1.4, z: p.z - s * 0.6 },
    shot, hit: false, done: true, grade: 'late', dive: false,
  };
  m.events.push({ type: 'whiff', side });
}

export function target(side: Side, shot: Shot, input: Input, rng: () => number) {
  const s = sign(side);
  const depth = { clear: 5.4, smash: 3.9, drop: 1.6 }[shot];
  // mz < 0 is "toward -z"; pushing toward the opponent hits deeper
  const push = clamp(-input.mz * s, -1, 1);
  const jitter = () => (rng() - 0.5) * 0.3;
  return {
    x: clamp(input.mx * 2.25 + jitter(), -COURT.halfWidth + 0.35, COURT.halfWidth - 0.35),
    z: -s * clamp(depth + push * 0.8 + jitter(), 1.1, COURT.halfLength - 0.45),
  };
}

export const ELEV: Record<Shot, number> = { clear: 0.72, smash: -0.3, drop: 0.35 };

function strike(m: Match, side: Side, input: Input) {
  const sw = m.players[side].swing!;
  const from = { ...sw.contact };
  const to = target(side, sw.shot, input, m.rng);
  let elev = ELEV[sw.shot];
  if (sw.grade === 'perfect') {
    // faster and flatter
    elev -= sw.shot === 'smash' ? 0.12 : sw.shot === 'clear' ? 0.14 : 0;
  } else if (sw.grade === 'late' && m.phase === 'rally') {
    // a scrambled return floats up short, ready to be smashed
    elev = 0.95;
    to.z = -sign(side) * (2.4 + m.rng());
  }
  m.shuttle.p = { ...from };
  m.shuttle.v = solveShot(from, to, elev);
  sw.hit = true;
  if (m.phase === 'serve') m.phase = 'rally';
  m.lastHitter = side;
  m.hits++;
  m.events.push({ type: 'hit', side, shot: sw.shot, pos: from, grade: sw.grade, dive: sw.dive });
}

function endRally(m: Match, loser: Side, reason: 'landed' | 'out') {
  m.phase = 'dead';
  m.timer = 0;
  const winner = (1 - loser) as Side;
  m.score[winner]++;
  m.server = winner;
  m.events.push({ type: 'end', pos: { ...m.shuttle.p }, loser, reason });
  m.shuttle.v = { x: 0, y: 0, z: 0 };
  for (const p of m.players) { p.swing = null; p.buffered = null; p.vx = p.vz = 0; p.dash = p.down = 0; }
}

/** Where `side` should stand to take the incoming shuttle, or null if it is not coming. */
export function intercept(m: Match, side: Side): { x: number; z: number; land: Vec3 } | null {
  if (m.phase !== 'rally' || m.lastHitter === side) return null;
  const s = sign(side);
  const b: Body = { p: { ...m.shuttle.p }, v: { ...m.shuttle.v } };
  let at: Vec3 | null = null;
  for (let i = 0; i < 600 && b.p.y > 0.08; i++) {
    integrate(b, DT);
    if (!at && b.p.z * s > 0.3 && b.v.y < 0 && b.p.y < 2.2) at = { ...b.p };
  }
  const hit = at ?? b.p;
  return { x: hit.x - s * RULES.stance * 0.7, z: s * Math.max(0.6, hit.z * s + RULES.stance * 0.7), land: { ...b.p } };
}

function movePlayer(m: Match, side: Side, input: Input) {
  const p = m.players[side], s = sign(side);
  const sw = p.swing;
  p.cool = Math.max(0, p.cool - DT);
  p.down = Math.max(0, p.down - DT);
  if (input.dash && !p.cool && !p.down && !sw && m.phase === 'rally' && (input.mx || input.mz)) {
    const len = Math.hypot(input.mx, input.mz);
    p.vx = (input.mx / len) * RULES.dashSpeed;
    p.vz = (input.mz / len) * RULES.dashSpeed;
    p.dash = RULES.dashTime;
    p.cool = RULES.dashCooldown;
    m.events.push({ type: 'dash', side });
  }
  if (sw && !sw.done && sw.t < sw.contactT && m.phase === 'rally') {
    // lunge so the racket arrives where the shuttle will be
    const tx = sw.contact.x - RULES.stance * 0.7 * s;
    const tz = sw.contact.z + RULES.stance * 0.7 * s;
    const left = Math.max(sw.contactT - sw.t, DT);
    p.vx = clamp((tx - p.x) / left, -9, 9);
    p.vz = clamp((tz - p.z) / left, -9, 9);
  } else if (p.dash > 0) {
    p.dash -= DT;
  } else {
    let { mx, mz } = input;
    // footwork help: with no direction held, drift toward the incoming shuttle
    const help = input.assist && !mx && !mz ? intercept(m, side) : null;
    if (help) {
      const dx = help.x - p.x, dz = help.z - p.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.1) { mx = (dx / d) * 0.4 * Math.min(1, d * 2); mz = (dz / d) * 0.4 * Math.min(1, d * 2); }
    }
    const len = Math.max(1, Math.hypot(mx, mz));
    const slow = p.down ? 0.05 : sw && sw.t < sw.contactT + 0.2 ? 0.35 : 1;
    const k = 1 - Math.exp(-DT * 18);
    p.vx += ((mx / len) * RULES.speed * slow - p.vx) * k;
    p.vz += ((mz / len) * RULES.speed * slow - p.vz) * k;
    if (m.phase === 'serve' && side === m.server) p.vx = p.vz = 0;
  }
  p.x = clamp(p.x + p.vx * DT, -COURT.halfWidth, COURT.halfWidth);
  const near = 0.55, far = COURT.halfLength + 0.2;
  p.z = s * clamp((p.z + p.vz * DT) * s, near, far);
}

/** Advance one fixed step. Events are appended to m.events for the caller to drain. */
export function step(m: Match, inputs: [Input, Input]): void {
  m.timer += DT;
  if (m.phase === 'over') return;
  if (m.phase === 'dead') {
    if (m.timer > 1.7) {
      const w = m.score.findIndex((v) => v >= RULES.winScore);
      if (w >= 0) { m.phase = 'over'; m.events.push({ type: 'over', winner: w as Side }); }
      else startPoint(m);
    }
    return;
  }

  for (const side of [0, 1] as Side[]) {
    const p = m.players[side], input = inputs[side];
    if (input.shot) {
      const grade = m.phase === 'rally' && m.lastHitter !== side ? gradeFor(timeToIdeal(m, side)) : 'good';
      p.buffered = { shot: input.shot, t: 0, grade };
    }
    if (p.swing) {
      p.swing.t += DT;
      if (p.swing.t > p.swing.contactT + 0.3) p.swing = null;
    }
    if (p.buffered && !p.swing) {
      if (startSwing(m, side, p.buffered.shot, p.buffered.grade)) p.buffered = null;
      else if ((p.buffered.t += DT) > RULES.buffer) { whiff(m, side, p.buffered.shot); p.buffered = null; }
    }
    movePlayer(m, side, input);
  }

  if (m.phase === 'serve') {
    m.shuttle.p = servePosition(m);
    const sw = m.players[m.server].swing;
    if (!sw && m.timer > 3) startSwing(m, m.server, 'clear', 'good');
    if (sw && !sw.hit && sw.t >= sw.contactT) strike(m, m.server, inputs[m.server]);
    return;
  }

  const prev = { ...m.shuttle.p };
  integrate(m.shuttle);
  const p = m.shuttle.p;

  for (const side of [0, 1] as Side[]) {
    const sw = m.players[side].swing;
    if (sw && !sw.done && !sw.hit && sw.t >= sw.contactT) strike(m, side, inputs[side]);
  }

  if (prev.z !== 0 && Math.sign(prev.z) !== Math.sign(p.z)) {
    const y = prev.y + (p.y - prev.y) * (prev.z / (prev.z - p.z));
    if (y < COURT.netHeight && Math.abs(p.x) <= COURT.halfWidth + 0.2) {
      m.events.push({ type: 'net', pos: { x: p.x, y, z: 0 } });
      p.z = Math.sign(prev.z) * 0.08;
      m.shuttle.v.z *= -0.08;
      m.shuttle.v.x *= 0.2;
      m.shuttle.v.y = Math.min(m.shuttle.v.y, 0) * 0.3;
    }
  }

  if (p.y <= 0.08) {
    p.y = 0.08;
    const inCourt = Math.abs(p.x) <= COURT.halfWidth && Math.abs(p.z) <= COURT.halfLength;
    const floorSide: Side = p.z > 0 ? 0 : 1;
    endRally(m, inCourt ? floorSide : m.lastHitter, inCourt ? 'landed' : 'out');
    return;
  }
}
