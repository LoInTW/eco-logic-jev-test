import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { Action } from '../src/shared/types';
import { SOLUTIONS, createLevel } from '../src/server/game/levels';
import { replay, step } from '../src/server/game/simulation';

const R: Action = 'MOVE_RIGHT';
const L: Action = 'MOVE_LEFT';
const I: Action = 'INTERACT';
const W: Action = 'WAIT';

describe('Level 1 - Water & Floating', () => {
  it('is won by boarding the crate, opening the valve and riding the crate up', () => {
    const end = replay(createLevel(1), SOLUTIONS[1] as Action[]);
    assert.equal(end.status, 'won');
    assert.equal(end.tick, SOLUTIONS[1].length);
  });

  it('starts with an empty pool; opening the valve raises water 1 row per tick up to the max', () => {
    let s = replay(createLevel(1), [R, R, R]);
    assert.equal(s.waterTop, null);
    s = step(s, I);
    assert.equal(s.valve?.open, true);
    assert.equal(s.waterTop, 8);
    s = replay(s, [W, W, W, W, W]);
    assert.equal(s.waterTop, 5, 'water stops at pool.maxTop');
  });

  it('floats the crate to the surface and carries the player', () => {
    const s = replay(createLevel(1), [R, R, R, R, I, W, W]);
    assert.deepEqual({ x: s.crates[0].x, y: s.crates[0].y }, { x: 5, y: 6 });
    assert.deepEqual(s.player, { x: 5, y: 5 });
  });

  it('becomes unsolvable when the crate rises before the player boards it', () => {
    const s = replay(createLevel(1), [R, R, R, I, W, W, W, W]);
    assert.equal(s.crates[0].y, 5, 'crate floated out of reach (2 tiles above the floor)');
    assert.deepEqual(s.player, { x: 4, y: 6 });
    const stepped = step(s, R);
    assert.equal(stepped.status, 'failed', 'stepping right lands in the water under the crate');
    assert.match(stepped.failReason ?? '', /water/);
  });

  it('cannot climb the tower without the water', () => {
    const s = replay(createLevel(1), [R, R, R, R, R, R]);
    assert.deepEqual(s.player, { x: 5, y: 7 });
  });
});

describe('Level 2 - Fire & Ice', () => {
  it('is won by melting the ice pillar and putting the fire out before the crate burns', () => {
    const end = replay(createLevel(2), SOLUTIONS[2] as Action[]);
    assert.equal(end.status, 'won');
  });

  it('melts adjacent ice and lowers the crate onto the floor', () => {
    const s = replay(createLevel(2), [R, R, R, I, W, W, W]);
    assert.equal(s.ices.length, 0);
    assert.deepEqual({ x: s.crates[0].x, y: s.crates[0].y }, { x: 7, y: 8 });
  });

  it('burns the crate if the fire is left lit too long', () => {
    const s = replay(createLevel(2), [R, R, R, I, W, W, W, W]);
    assert.equal(s.crates.length, 0);
    assert.ok(s.events.some((e) => e.includes('burned')));
  });

  it('kills the player who walks into a lit brazier', () => {
    const s = replay(createLevel(2), [R, R, R, I, R]);
    assert.equal(s.status, 'failed');
    assert.match(s.failReason ?? '', /fire/);
  });

  it('blocks the path while the ice pillar stands', () => {
    const s = replay(createLevel(2), [R, R, R, R, R, R]);
    assert.deepEqual(s.player, { x: 6, y: 8 });
  });
});

describe('determinism and immutability', () => {
  it('produces identical states for identical action sequences', () => {
    const seq: Action[] = [R, L, I, W, R, R, I, W, W, R];
    assert.deepEqual(replay(createLevel(1), seq), replay(createLevel(1), seq));
    assert.deepEqual(replay(createLevel(2), seq), replay(createLevel(2), seq));
  });

  it('never mutates the input state', () => {
    const initial = createLevel(1);
    const snapshot = JSON.stringify(initial);
    replay(initial, SOLUTIONS[1] as Action[]);
    assert.equal(JSON.stringify(initial), snapshot);
  });

  it('ignores actions after the level is finished', () => {
    const won = replay(createLevel(1), SOLUTIONS[1] as Action[]);
    const after = step(won, L);
    assert.equal(after.status, 'won');
    assert.deepEqual(after.player, won.player);
    assert.equal(after.tick, won.tick);
  });
});
