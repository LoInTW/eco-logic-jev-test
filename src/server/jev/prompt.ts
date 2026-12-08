import { ACTIONS, type Action, type GameState, type StepLog } from '../../shared/types';
import { isWithinReach, step } from '../game/simulation';
import type { ChoiceQuestion, JevRequest } from './adapter';

/**
 * Builds the structured JEV request and validates JEV's answers.
 *
 * One request = one model call, with three choice questions answered together:
 *   factor     -> analyse the environmental factors
 *   prediction -> predict the next environment change
 *   action     -> the single action the game will execute
 */

const RULES: readonly string[] = [
  'Coordinates are (x,y); y=0 is the top row, larger y is lower.',
  'Each turn the player performs exactly ONE action, then the environment advances one tick.',
  'MOVE_LEFT / MOVE_RIGHT move one tile. If the tile is blocked the player climbs up 1 tile when the tile above the player and the tile above the target are both free. Climbing 2 tiles is impossible.',
  'Solid terrain, crates and ice block movement and can be stood on. After moving the player falls until something is below.',
  'INTERACT uses a valve or brazier within 1 tile (diagonals included).',
  'WAIT does nothing for one tick.',
  'Valve: once opened it stays open. Water then rises 1 row per tick up to its maximum surface row.',
  'Crates in water float up 1 row per tick to the water surface and carry whoever stands on them.',
  'Entering water drowns the player (level failed).',
  'Brazier: INTERACT toggles it lit/unlit. Walking into a lit brazier burns the player (level failed). An unlit brazier can be walked through.',
  'Each tick every ice block orthogonally next to a lit brazier loses 1 hp; at 0 hp it disappears.',
  'Crates and ice fall when nothing supports them.',
  'A crate orthogonally next to a lit brazier for 2 consecutive ticks burns and disappears.',
  'Reach the exit tile to win.',
];

const LEGEND = '# solid, . air, P player, E exit, C crate, I ice, ~ water, V valve(closed), v valve(open), F brazier(lit), f brazier(unlit)';

const ACTION_CRITERIA: Readonly<Record<Action, string>> = {
  MOVE_LEFT: 'Move one tile left (climb 1 tile if blocked and the space above is free).',
  MOVE_RIGHT: 'Move one tile right (climb 1 tile if blocked and the space above is free).',
  INTERACT: 'Use the valve or brazier within 1 tile (open the valve / toggle the brazier).',
  WAIT: 'Do nothing for one tick and let the environment change.',
};

export const QUESTIONS: Readonly<Record<'factor' | 'prediction' | 'action', ChoiceQuestion>> = {
  factor: {
    type: 'choice',
    instructions: 'Analyse the environment. Which environmental factor matters most right now for reaching the exit?',
    criteria: {
      WATER_LEVEL: 'The water level in the pit and how it will rise.',
      FLOATING_CRATE: 'A crate floating on the water and carrying the player upward.',
      FIRE_AND_ICE: 'The brazier melting the ice blocks.',
      CRATE_AS_STEP: 'Using a crate as a step to climb a height difference.',
      HAZARD: 'An immediate danger: drowning, burning, or the crate burning.',
      TERRAIN_HEIGHT: 'Walls and ledges that require climbing.',
    },
  },
  prediction: {
    type: 'choice',
    instructions: 'Predict: after the best next action, what is the most significant change in the environment on the next tick?',
    criteria: {
      NO_CHANGE: 'Nothing in the environment changes.',
      WATER_RISES: 'The water rises one row.',
      CRATE_RISES: 'A crate floats up one row.',
      ICE_MELTS: 'An ice block loses hp or disappears.',
      OBJECT_FALLS: 'A crate or ice block falls down.',
      CRATE_BURNS: 'A crate starts smoking or burns.',
      PLAYER_DIES: 'The player drowns or burns.',
      PLAYER_WINS: 'The player reaches the exit.',
    },
  },
  action: {
    type: 'choice',
    instructions:
      'Choose the single best next action so the player eventually reaches the exit. Walking alone cannot reach the exit: devices (valve, brazier) change the environment over the following ticks, and WAIT lets those changes happen. Each option lists what happens on the next tick if chosen. Avoid actions that kill the player or make the level unsolvable.',
    criteria: ACTION_CRITERIA,
  },
};

/**
 * One-tick outcome of an action, computed by the deterministic simulation.
 * Only the immediate next tick is revealed; multi-step planning is still up to JEV.
 */
export function describeOutcome(s: GameState, action: Action): string {
  const next = step(s, action);
  const status = next.status === 'won' ? ' LEVEL WON.' : next.status === 'failed' ? ` LEVEL FAILED: ${next.failReason}` : '';
  const lost = next.crates.length < s.crates.length ? ' IRREVERSIBLE: a crate is destroyed and can never be used again.' : '';
  const atRisk = next.crates.some((c) => c.heat > 0) ? ' WARNING: a crate is smoking and burns next tick if the brazier stays lit.' : '';
  return `${next.events.join(' ') || 'Nothing happens.'}${status}${lost}${atRisk}`;
}

const PROJECTION_TICKS = 6;

/**
 * What the environment does on its own after `s` if the player only WAITs,
 * for up to PROJECTION_TICKS ticks (stops early when nothing changes or the level ends).
 */
export function projectWaiting(s: GameState): string {
  const notes: string[] = [];
  let cur = s;
  for (let t = 1; t <= PROJECTION_TICKS && cur.status === 'playing'; t += 1) {
    const next = step(cur, 'WAIT');
    const events = next.events.filter((e) => e !== 'Player waits.');
    if (events.length === 0) break;
    const lost = next.crates.length < cur.crates.length ? ' (crate lost forever)' : '';
    notes.push(`+${t}: ${events.join(' ')}${lost}`);
    cur = next;
  }
  return notes.length > 0 ? notes.join(' ') : 'nothing else changes.';
}

/** Questions for the current state: the action options carry their one-tick outcome. */
/** What INTERACT / WAIT mean in the current state (facts only). */
function actionMeaning(s: GameState, a: Action): string {
  if (a === 'INTERACT') {
    if (s.valve && isWithinReach(s.player, s.valve)) {
      return s.valve.open ? 'The valve is already open; INTERACT does nothing.' : 'Open the valve: water starts rising in the pit, one row per tick.';
    }
    if (s.fire && isWithinReach(s.player, s.fire)) {
      const iceLeft = totalIceHp(s);
      if (s.fire.lit) {
        return iceLeft > 0
          ? `Extinguish the brazier: melting STOPS and ${iceLeft} hp of ice keeps standing.`
          : 'Extinguish the brazier: nothing is left to melt.';
      }
      return `Light the brazier: ice next to it starts melting, 1 hp per tick (${iceLeft} hp of ice in total).`;
    }
    return 'No device within reach; INTERACT does nothing.';
  }
  if (a === 'WAIT') {
    const rising = s.valve?.open && s.pool && (s.waterTop ?? s.pool.bottom + 1) > s.pool.maxTop;
    if (rising) return 'Do nothing for one tick; the water keeps rising.';
    if (s.fire?.lit && totalIceHp(s) > 0) return `Do nothing for one tick; the lit brazier keeps melting the ice (${totalIceHp(s)} hp of ice left).`;
    if (s.fire?.lit) return 'Do nothing for one tick; the brazier stays lit.';
    return 'Do nothing for one tick. No process is active, so nothing changes.';
  }
  return ACTION_CRITERIA[a];
}

function totalIceHp(s: GameState): number {
  return s.ices.reduce((sum, i) => sum + i.hp, 0);
}

export function buildQuestions(s: GameState): Readonly<Record<'factor' | 'prediction' | 'action', ChoiceQuestion>> {
  const criteria = Object.fromEntries(
    ACTIONS.map((a) => {
      const next = step(s, a);
      if (next.status === 'failed') return [a, `FATAL: choosing this fails the level (${next.failReason}).`];
      const later = next.status === 'playing' ? ` Then, if the player only WAITs afterwards: ${projectWaiting(next)}` : '';
      return [a, `${actionMeaning(s, a)} If chosen now, next tick: ${describeOutcome(s, a)}${later}`];
    }),
  );
  return { ...QUESTIONS, action: { ...QUESTIONS.action, criteria } };
}

/** ASCII map rows. Priority: player > crate > ice > brazier > valve > exit > water > terrain. */
export function renderAscii(s: GameState): string[] {
  const symbolAt = (x: number, y: number): string => {
    if (s.player.x === x && s.player.y === y) return 'P';
    if (s.crates.some((c) => c.x === x && c.y === y)) return 'C';
    if (s.ices.some((i) => i.x === x && i.y === y)) return 'I';
    if (s.fire && s.fire.x === x && s.fire.y === y) return s.fire.lit ? 'F' : 'f';
    if (s.valve && s.valve.x === x && s.valve.y === y) return s.valve.open ? 'v' : 'V';
    if (s.exit.x === x && s.exit.y === y) return 'E';
    if (s.pool && s.waterTop !== null && x >= s.pool.x0 && x <= s.pool.x1 && y >= s.waterTop && y <= s.pool.bottom) return '~';
    return s.terrain[y][x];
  };
  return s.terrain.map((row, y) => `y=${String(y).padStart(2, '0')} ${[...row].map((_, x) => symbolAt(x, y)).join('')}`);
}

function describeObjects(s: GameState): string[] {
  const lines = [
    `Player at (${s.player.x},${s.player.y}). Exit at (${s.exit.x},${s.exit.y}).`,
    ...s.crates.map((c) => `Crate ${c.id} at (${c.x},${c.y}), heat ${c.heat}.`),
    ...s.ices.map((i) => `Ice ${i.id} at (${i.x},${i.y}), hp ${i.hp}.`),
  ];
  if (s.valve) lines.push(`Valve at (${s.valve.x},${s.valve.y}), ${s.valve.open ? 'OPEN' : 'closed'}.`);
  if (s.fire) lines.push(`Brazier at (${s.fire.x},${s.fire.y}), ${s.fire.lit ? 'LIT' : 'unlit'}.`);
  if (s.pool) {
    const level = s.waterTop === null ? 'empty' : `surface at row ${s.waterTop}`;
    lines.push(`Water pit columns ${s.pool.x0}-${s.pool.x1}, bottom row ${s.pool.bottom}, max surface row ${s.pool.maxTop}; currently ${level}.`);
  }
  return lines;
}

/** Environmental processes currently running, stated as facts. */
function describeProcesses(s: GameState): string[] {
  const lines: string[] = [];
  if (s.valve?.open && s.pool) {
    const top = s.waterTop ?? s.pool.bottom + 1;
    const remaining = top - s.pool.maxTop;
    lines.push(remaining > 0
      ? `Active process: water is rising 1 row per tick; ${remaining} more tick(s) until it reaches its maximum (row ${s.pool.maxTop}).`
      : 'Water is at its maximum level and will not rise further.');
  }
  if (s.fire?.lit) {
    const fire = s.fire;
    const ice = s.ices.filter((i) => Math.abs(i.x - fire.x) + Math.abs(i.y - fire.y) === 1);
    const crates = s.crates.filter((c) => Math.abs(c.x - fire.x) + Math.abs(c.y - fire.y) === 1);
    lines.push(`Active process: the brazier is lit. ${ice.length > 0 ? `Ice next to it melts 1 hp per tick (${ice.map((i) => `${i.id} hp ${i.hp}`).join(', ')}).` : 'No ice is next to it.'}${crates.length > 0 ? ` Crate next to it has heat ${crates.map((c) => c.heat).join(', ')}/2 and burns at 2.` : ''}`);
  }
  if (lines.length === 0) lines.push('No environmental process is active: WAIT changes nothing until a device is used.');
  lines.push(describeHazards(s));
  return lines;
}

/**
 * Dangers that happen even if the player stays still (WAIT), computed from the rules.
 * Fatal moves are not listed here: each action option already states its own outcome.
 */
function describeHazards(s: GameState): string {
  const waitNext = step(s, 'WAIT');
  if (waitNext.status === 'failed') return `Hazard while standing still: ${waitNext.failReason}`;
  if (waitNext.crates.length < s.crates.length) {
    return 'Hazard while standing still: a crate burns on the next tick unless the brazier is extinguished now.';
  }
  if (waitNext.crates.some((c) => c.heat > 0)) {
    return 'Hazard while standing still: a crate will be next to the lit brazier and start heating up.';
  }
  return 'Standing still (WAIT) is safe right now: nothing is endangered on the next tick.';
}

const NO_EFFECT_PATTERNS = ['is blocked', 'Nothing to interact with', 'already open'];

/**
 * Plain facts about the current situation (no solution hints):
 * which devices are within INTERACT reach, and whether the last action changed anything.
 */
export function describeSituation(s: GameState, recentSteps: readonly StepLog[]): string[] {
  const devices = [
    s.valve && isWithinReach(s.player, s.valve) ? `Valve at (${s.valve.x},${s.valve.y}), ${s.valve.open ? 'open' : 'closed'}` : null,
    s.fire && isWithinReach(s.player, s.fire) ? `Brazier at (${s.fire.x},${s.fire.y}), ${s.fire.lit ? 'lit' : 'unlit'}` : null,
  ].filter((d): d is string => d !== null);
  const lines = [
    devices.length > 0 ? `Within INTERACT reach: ${devices.join('; ')}.` : 'Within INTERACT reach: nothing.',
    ...describeProcesses(s),
  ];

  const last = recentSteps.at(-1);
  if (last?.action) {
    const noEffect = last.events.some((e) => NO_EFFECT_PATTERNS.some((p) => e.includes(p)));
    lines.push(`Last action ${last.action} ${noEffect ? 'had NO effect' : 'had an effect'}: ${last.events.join(' ') || '-'}`);
    let repeats = 0;
    for (const st of [...recentSteps].reverse()) {
      const same = st.action === last.action && st.events.some((e) => NO_EFFECT_PATTERNS.some((p) => e.includes(p)));
      if (!same) break;
      repeats += 1;
    }
    if (repeats > 1) lines.push(`${last.action} has had no effect ${repeats} times in a row.`);
  }
  return lines;
}

function describeHistory(steps: readonly StepLog[]): string[] {
  return steps.map(
    (st) => `#${st.index} tick ${st.tickBefore} ${st.action ?? 'NO_ACTION'}${st.error ? ` [error: ${st.error}]` : ''} -> ${st.events.join(' ') || '-'}`,
  );
}

export interface PromptContext {
  readonly state: GameState;
  readonly callsUsed: number;
  readonly maxCalls: number;
  readonly recentSteps: readonly StepLog[];
}

export function buildJevRequest(ctx: PromptContext): JevRequest {
  const { state } = ctx;
  return {
    state: {
      level: state.level,
      level_name: state.name,
      goal: `Move the player P to the exit E at (${state.exit.x},${state.exit.y}).`,
      tick: state.tick,
      model_calls: `${ctx.callsUsed}/${ctx.maxCalls}`,
      rules: RULES,
      legend: LEGEND,
      map: renderAscii(state),
      objects: describeObjects(state),
      situation: describeSituation(state, ctx.recentSteps),
      recent_steps: describeHistory(ctx.recentSteps),
    },
    questions: buildQuestions(state),
  };
}

export interface Decision {
  readonly analysis: string;
  readonly prediction: string;
  readonly action: Action;
}

export type ParseResult = { readonly ok: true; readonly decision: Decision } | { readonly ok: false; readonly error: string };

interface ChoiceAnswer {
  readonly choice: string;
  readonly confidence: number | null;
}

function readChoice(answers: Record<string, unknown>, key: string, allowed: readonly string[]): ChoiceAnswer | string {
  const a = answers[key];
  if (a === null || typeof a !== 'object') return `answer "${key}" missing`;
  const { type, choice, confidence } = a as Record<string, unknown>;
  if (type === 'refusal') return `JEV refused question "${key}"`;
  if (typeof choice !== 'string' || !allowed.includes(choice)) return `answer "${key}" has invalid choice "${String(choice)}"`;
  return { choice, confidence: typeof confidence === 'number' ? confidence : null };
}

function describe(label: string, a: ChoiceAnswer | string): string {
  if (typeof a === 'string') return `${label}: (${a})`;
  return `${label}: ${a.choice}${a.confidence === null ? '' : ` (confidence ${a.confidence.toFixed(2)})`}`;
}

/** Validates JEV's untrusted answers. Only the action is mandatory. Never throws. */
export function parseAnswers(answers: unknown): ParseResult {
  if (answers === null || typeof answers !== 'object') return { ok: false, error: 'Answers is not an object.' };
  const record = answers as Record<string, unknown>;
  const action = readChoice(record, 'action', ACTIONS);
  if (typeof action === 'string') return { ok: false, error: action };
  const factor = readChoice(record, 'factor', Object.keys(QUESTIONS.factor.criteria));
  const prediction = readChoice(record, 'prediction', Object.keys(QUESTIONS.prediction.criteria));
  return {
    ok: true,
    decision: {
      analysis: describe('Key factor', factor),
      prediction: describe('Next tick', prediction),
      action: action.choice as Action,
    },
  };
}
