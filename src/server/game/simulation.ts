import type { Action, Crate, GameState, Ice, Pos } from '../../shared/types';

/**
 * Deterministic, pure turn-based simulation.
 * Every call returns a new state; inputs are never mutated. No randomness, no clocks.
 *
 * One step = (1) apply the player's action, (2) settle the player under gravity,
 * (3) run one environment tick: water rise -> crate float -> ice melt -> object gravity
 * -> crate burning -> player gravity -> win / fail check.
 */

const BURN_TICKS = 2;

// ---------- queries ----------

function inBounds(s: GameState, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < s.width && y < s.height;
}

function isTerrainSolid(s: GameState, x: number, y: number): boolean {
  return !inBounds(s, x, y) || s.terrain[y][x] === '#';
}

function crateAt(s: GameState, x: number, y: number): Crate | undefined {
  return s.crates.find((c) => c.x === x && c.y === y);
}

function iceAt(s: GameState, x: number, y: number): Ice | undefined {
  return s.ices.find((i) => i.x === x && i.y === y);
}

/** Solid for movement and support: terrain, crates and ice. */
export function isBlocked(s: GameState, x: number, y: number): boolean {
  return isTerrainSolid(s, x, y) || crateAt(s, x, y) !== undefined || iceAt(s, x, y) !== undefined;
}

export function isWater(s: GameState, x: number, y: number): boolean {
  const { pool, waterTop } = s;
  if (!pool || waterTop === null) return false;
  return x >= pool.x0 && x <= pool.x1 && y >= waterTop && y <= pool.bottom;
}

function isLitFire(s: GameState, x: number, y: number): boolean {
  return s.fire !== null && s.fire.lit && s.fire.x === x && s.fire.y === y;
}

function isOrthAdjacent(a: Pos, b: Pos): boolean {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y) === 1;
}

export function isWithinReach(a: Pos, b: Pos): boolean {
  return Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) <= 1;
}

function withEvent(s: GameState, event: string): GameState {
  return { ...s, events: [...s.events, event] };
}

// ---------- player action ----------

function movePlayer(s: GameState, dx: -1 | 1): GameState {
  const { x, y } = s.player;
  const dir = dx < 0 ? 'left' : 'right';
  const nx = x + dx;
  if (!isBlocked(s, nx, y)) {
    return withEvent({ ...s, player: { x: nx, y } }, `Player moves ${dir} to (${nx},${y}).`);
  }
  if (!isBlocked(s, x, y - 1) && !isBlocked(s, nx, y - 1)) {
    return withEvent({ ...s, player: { x: nx, y: y - 1 } }, `Player climbs ${dir} onto (${nx},${y - 1}).`);
  }
  return withEvent(s, `Player is blocked moving ${dir}.`);
}

function interact(s: GameState): GameState {
  const { valve, fire, player } = s;
  if (valve && isWithinReach(player, valve)) {
    if (valve.open) return withEvent(s, 'Valve is already open.');
    return withEvent({ ...s, valve: { ...valve, open: true } }, 'Valve opened. Water starts flowing into the pit.');
  }
  if (fire && isWithinReach(player, fire)) {
    const lit = !fire.lit;
    return withEvent({ ...s, fire: { ...fire, lit } }, lit ? 'Brazier lit.' : 'Brazier extinguished.');
  }
  return withEvent(s, 'Nothing to interact with.');
}

function applyAction(s: GameState, action: Action): GameState {
  switch (action) {
    case 'MOVE_LEFT':
      return movePlayer(s, -1);
    case 'MOVE_RIGHT':
      return movePlayer(s, 1);
    case 'INTERACT':
      return interact(s);
    case 'WAIT':
      return withEvent(s, 'Player waits.');
  }
}

// ---------- environment ----------

function settlePlayer(s: GameState): GameState {
  let { y } = s.player;
  const { x } = s.player;
  while (!isBlocked(s, x, y + 1) && !isWater(s, x, y)) y += 1;
  if (y === s.player.y) return s;
  return withEvent({ ...s, player: { x, y } }, `Player falls to (${x},${y}).`);
}

function riseWater(s: GameState): GameState {
  if (!s.pool || !s.valve?.open) return s;
  const next = s.waterTop === null ? s.pool.bottom : Math.max(s.pool.maxTop, s.waterTop - 1);
  if (next === s.waterTop) return s;
  return withEvent({ ...s, waterTop: next }, `Water rises to row ${next}.`);
}

function floatCrate(s: GameState, id: string): GameState {
  const crate = s.crates.find((c) => c.id === id);
  if (!crate || s.waterTop === null || !isWater(s, crate.x, crate.y) || crate.y <= s.waterTop) return s;
  const carriesPlayer = s.player.x === crate.x && s.player.y === crate.y - 1;
  const freeRow = carriesPlayer ? crate.y - 2 : crate.y - 1;
  if (isBlocked(s, crate.x, freeRow)) return s;
  const crates = s.crates.map((c) => (c.id === id ? { ...c, y: c.y - 1 } : c));
  const player = carriesPlayer ? { x: s.player.x, y: s.player.y - 1 } : s.player;
  const note = carriesPlayer ? ' carrying the player' : '';
  return withEvent({ ...s, crates, player }, `Crate floats up to row ${crate.y - 1}${note}.`);
}

function floatCrates(s: GameState): GameState {
  const ids = [...s.crates].sort((a, b) => a.y - b.y).map((c) => c.id);
  return ids.reduce(floatCrate, s);
}

function meltIce(s: GameState): GameState {
  const fire = s.fire;
  if (!fire?.lit) return s;
  const events: string[] = [];
  const ices = s.ices
    .map((ice) => (isOrthAdjacent(ice, fire) ? { ...ice, hp: ice.hp - 1 } : ice))
    .filter((ice) => {
      const touched = isOrthAdjacent(ice, fire);
      if (touched && ice.hp <= 0) events.push(`Ice at (${ice.x},${ice.y}) melted away.`);
      else if (touched) events.push(`Ice at (${ice.x},${ice.y}) is melting (hp ${ice.hp}).`);
      return ice.hp > 0;
    });
  return { ...s, ices, events: [...s.events, ...events] };
}

function dropObject(s: GameState, id: string): GameState {
  const obj = s.crates.find((c) => c.id === id) ?? s.ices.find((i) => i.id === id);
  if (!obj) return s;
  let y = obj.y;
  const occupiedByPlayer = (yy: number): boolean => s.player.x === obj.x && s.player.y === yy;
  while (!isBlocked(s, obj.x, y + 1) && !occupiedByPlayer(y + 1) && !isWater(s, obj.x, y)) y += 1;
  if (y === obj.y) return s;
  const crates = s.crates.map((c) => (c.id === id ? { ...c, y } : c));
  const ices = s.ices.map((i) => (i.id === id ? { ...i, y } : i));
  const kind = id.startsWith('crate') ? 'Crate' : 'Ice';
  return withEvent({ ...s, crates, ices }, `${kind} falls to (${obj.x},${y}).`);
}

function applyObjectGravity(s: GameState): GameState {
  const ids = [...s.crates, ...s.ices].sort((a, b) => b.y - a.y).map((o) => o.id);
  return ids.reduce(dropObject, s);
}

function burnCrates(s: GameState): GameState {
  const fire = s.fire;
  if (!fire) return s;
  const events: string[] = [];
  const crates = s.crates
    .map((c) => ({ ...c, heat: fire.lit && isOrthAdjacent(c, fire) ? c.heat + 1 : 0 }))
    .filter((c) => {
      if (c.heat >= BURN_TICKS) events.push(`Crate at (${c.x},${c.y}) burned to ashes.`);
      else if (c.heat > 0) events.push(`Crate at (${c.x},${c.y}) is next to the fire and starts smoking.`);
      return c.heat < BURN_TICKS;
    });
  return { ...s, crates, events: [...s.events, ...events] };
}

function resolveOutcome(s: GameState): GameState {
  const { x, y } = s.player;
  if (isLitFire(s, x, y)) return withEvent({ ...s, status: 'failed', failReason: 'Player walked into the fire.' }, 'Player burned.');
  if (isWater(s, x, y)) return withEvent({ ...s, status: 'failed', failReason: 'Player fell into the water.' }, 'Player drowned.');
  if (x === s.exit.x && y === s.exit.y) return withEvent({ ...s, status: 'won' }, 'Player reached the exit!');
  return s;
}

function environmentTick(s: GameState): GameState {
  const steps = [riseWater, floatCrates, meltIce, applyObjectGravity, burnCrates, settlePlayer, resolveOutcome];
  return steps.reduce((acc, fn) => (acc.status === 'playing' ? fn(acc) : acc), s);
}

/** Advance the game by exactly one player action. Pure and deterministic. */
export function step(state: GameState, action: Action): GameState {
  if (state.status !== 'playing') {
    return { ...state, events: ['Level already finished; action ignored.'] };
  }
  const afterAction = resolveOutcome(settlePlayer(applyAction({ ...state, events: [] }, action)));
  const next = afterAction.status === 'playing' ? environmentTick(afterAction) : afterAction;
  return { ...next, tick: state.tick + 1 };
}

/** Replay a list of actions from a state. */
export function replay(state: GameState, actions: readonly Action[]): GameState {
  return actions.reduce(step, state);
}
