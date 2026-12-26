import { describe, expect, it } from 'vitest';
import { createBot } from '../../src/core/bot';
import { createMatch, gradeFor, Input, RULES, Side, sign, step, target } from '../../src/core/match';
import { Body, COURT, integrate, solveShot } from '../../src/core/physics';

const fly = (from: { x: number; y: number; z: number }, v: { x: number; y: number; z: number }) => {
  const b: Body = { p: { ...from }, v: { ...v } };
  let netY = Infinity;
  for (let i = 0; i < 2000 && b.p.y > 0; i++) {
    const { z, y } = b.p;
    integrate(b);
    // height exactly at the net plane, not at the end of the step that crossed it
    if (Math.sign(z) !== Math.sign(b.p.z)) netY = y + (b.p.y - y) * (z / (z - b.p.z));
  }
  return { end: b.p, netY };
};

describe('shots', () => {
  it('every shot from every reachable spot clears the net and lands in the court', () => {
    const bad: string[] = [];
    // normal, perfect (flatter and faster) and scrambled returns
    const variants = { clear: [0.72, 0.58, 0.95], smash: [-0.3, -0.42, 0.95], drop: [0.35, 0.35, 0.95] } as const;
    for (const side of [0, 1] as Side[])
      for (const x of [-2.9, 0, 2.9])
        for (const y of [0.2, 0.8, 1.5, 2.2, 3.0])
          for (const depth of [0.3, 1, 3.5, 6.8])
            for (const shot of ['clear', 'smash', 'drop'] as const)
              for (const mx of [-1, 0, 1])
                for (const mz of [-1, 1]) {
                  if (shot === 'smash' && y < 1.9) continue;
                  const from = { x, y, z: sign(side) * depth };
                  const to = target(side, shot, { mx, mz, shot }, () => 0.5);
                  for (const elev of variants[shot]) {
                  const r = fly(from, solveShot(from, to, elev));
                  const inside = Math.abs(r.end.x) <= COURT.halfWidth && Math.abs(r.end.z) <= COURT.halfLength;
                  if (r.netY <= COURT.netHeight || !inside || r.end.z * sign(side) >= 0)
                    bad.push(`${side} ${shot} from ${x},${y},${depth} aim ${mx},${mz} net=${r.netY.toFixed(2)} end=${r.end.x.toFixed(2)},${r.end.z.toFixed(2)}`);
                  }
                }
    expect(bad).toEqual([]);
  }, 60_000);
});

describe('match', () => {
  const idle: Input = { mx: 0, mz: 0, shot: null };

  it('serves by itself and scores a point when nobody plays', () => {
    const m = createMatch(3);
    for (let i = 0; i < 120 * 12 && m.score[0] + m.score[1] === 0; i++) step(m, [idle, idle]);
    expect(m.score[0] + m.score[1]).toBe(1);
  });

  it('grades presses by how early they are', () => {
    expect([0.05, 0.18, 0.5].map(gradeFor)).toEqual(['late', 'perfect', 'good']);
  });

  it('a dash covers ground and then has to recharge', () => {
    const m = createMatch(2);
    while (m.phase !== 'rally' || m.players[0].swing) step(m, [idle, idle]);
    const x = m.players[0].x;
    for (let i = 0; i < 24; i++) step(m, [{ mx: 1, mz: 0, shot: null, dash: i === 0 }, idle]);
    expect(m.players[0].x - x).toBeGreaterThan(1.2);
    expect(m.players[0].cool).toBeGreaterThan(0);
  });

  it('plays 20 full bot matches with sane state throughout', () => {
    let hits = 0, points = 0, dives = 0;
    const grades: Record<string, number> = {};
    const reasons: Record<string, number> = {};
    for (let seed = 1; seed <= 20; seed++) {
      const m = createMatch(seed);
      const bots = [createBot(0), createBot(1)];
      let i = 0;
      for (; i < 120 * 900 && m.phase !== 'over'; i++) {
        step(m, [bots[0](m), bots[1](m)]);
        for (const e of m.events.splice(0)) {
          if (e.type === 'hit') {
            hits++;
            grades[e.grade] = (grades[e.grade] ?? 0) + 1;
            if (e.dive) dives++;
            const p = m.players[e.side];
            // racket reach: the player must be next to the shuttle at contact
            expect(Math.hypot(e.pos.x - p.x, e.pos.z - p.z)).toBeLessThan(1.6);
            expect(e.pos.y).toBeLessThanOrEqual(RULES.maxContactY);
          }
          if (e.type === 'end') { points++; reasons[e.reason] = (reasons[e.reason] ?? 0) + 1; }
        }
        const { p, v } = m.shuttle;
        if (![p.x, p.y, p.z, v.x, v.y, v.z].every(Number.isFinite)) throw new Error('NaN');
        if (Math.abs(p.x) > 12 || Math.abs(p.z) > 14 || p.y > 20) throw new Error(`escaped ${p.x} ${p.y} ${p.z}`);
      }
      expect(m.phase).toBe('over');
      expect(Math.max(...m.score)).toBe(RULES.winScore);
    }
    console.log('grades', JSON.stringify(grades), 'dives', dives);
    console.log('average rally hits', (hits / points).toFixed(1), reasons);
    expect(hits / points).toBeGreaterThan(3);
  }, 120_000);
});
