import type { GameState, LevelId } from '../../shared/types';

/**
 * Two fixed 12x10 rooms. y = 0 is the top row; '#' = solid, '.' = air.
 *
 * Level 1 (Water & Floating)
 *   The exit sits on a tower 3 tiles above the floor. The player can only climb 1 tile.
 *   A crate rests at the bottom of a 1-wide pit. Opening the valve fills the pit one row
 *   per tick; the crate floats on the surface and carries whoever stands on it.
 *   If the valve is opened and the crate rises before the player boards it, the crate
 *   ends up too high to step onto and the level becomes unsolvable.
 *
 * Level 2 (Fire & Ice)
 *   The exit is on a 2-tile ledge. A crate sits on top of a 2-block ice pillar that
 *   blocks the way. A brazier next to the pillar melts adjacent ice when lit.
 *   Melting lowers the crate to floor level where it becomes a step, but a crate that
 *   stays next to a lit fire for 2 ticks burns, and walking into a lit fire is fatal.
 */

const LEVEL_1: GameState = {
  level: 1,
  name: 'Water & Floating',
  width: 12,
  height: 10,
  tick: 0,
  terrain: [
    '############',
    '#..........#',
    '#..........#',
    '#..........#',
    '#.....######',
    '#.....######',
    '#.....######',
    '#####.######',
    '#####.######',
    '############',
  ],
  player: { x: 1, y: 6 },
  exit: { x: 7, y: 3 },
  crates: [{ id: 'crate-1', x: 5, y: 8, heat: 0 }],
  ices: [],
  valve: { x: 4, y: 6, open: false },
  fire: null,
  pool: { x0: 5, x1: 5, bottom: 8, maxTop: 5 },
  waterTop: null,
  status: 'playing',
  failReason: null,
  events: [],
};

const LEVEL_2: GameState = {
  level: 2,
  name: 'Fire & Ice',
  width: 12,
  height: 10,
  tick: 0,
  terrain: [
    '############',
    '#..........#',
    '#..........#',
    '#..........#',
    '#..........#',
    '#..........#',
    '#..........#',
    '#.......####',
    '#.......####',
    '############',
  ],
  player: { x: 2, y: 8 },
  exit: { x: 9, y: 6 },
  crates: [{ id: 'crate-1', x: 7, y: 6, heat: 0 }],
  ices: [
    { id: 'ice-1', x: 7, y: 8, hp: 2 },
    { id: 'ice-2', x: 7, y: 7, hp: 2 },
  ],
  valve: null,
  fire: { x: 6, y: 8, lit: false },
  pool: null,
  waterTop: null,
  status: 'playing',
  failReason: null,
  events: [],
};

const LEVELS: Readonly<Record<LevelId, GameState>> = { 1: LEVEL_1, 2: LEVEL_2 };

/** Returns the initial state of a level. States are immutable, so sharing is safe. */
export function createLevel(level: LevelId): GameState {
  return LEVELS[level];
}

/** Known solutions - used by the offline mock adapter and the tests. */
export const SOLUTIONS: Readonly<Record<LevelId, readonly string[]>> = {
  1: ['MOVE_RIGHT', 'MOVE_RIGHT', 'MOVE_RIGHT', 'MOVE_RIGHT', 'INTERACT', 'WAIT', 'WAIT', 'WAIT', 'MOVE_RIGHT', 'MOVE_RIGHT'],
  2: [
    'MOVE_RIGHT', 'MOVE_RIGHT', 'MOVE_RIGHT', 'INTERACT', 'WAIT', 'WAIT', 'WAIT', 'INTERACT',
    'MOVE_RIGHT', 'MOVE_RIGHT', 'MOVE_RIGHT', 'MOVE_RIGHT',
  ],
};
