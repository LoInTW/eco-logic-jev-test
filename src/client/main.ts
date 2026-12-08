import Phaser from 'phaser';
import type { Action, LevelId, StateView, UsageStats } from '../shared/types';
import { api } from './api';
import { GameScene } from './GameScene';
import { TILE } from './textures';

const GRID_W = 12;
const GRID_H = 10;
const ZOOM = 6;
const AUTO_DELAY_MS = 400;

const scene = new GameScene();
new Phaser.Game({
  type: Phaser.AUTO,
  parent: 'game',
  width: GRID_W * TILE,
  height: GRID_H * TILE,
  zoom: ZOOM,
  pixelArt: true,
  backgroundColor: '#111318',
  scene,
});

const $ = <T extends HTMLElement>(id: string): T => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el as T;
};

let current: StateView | null = null;
let autoRunning = false;
let requestInFlight = false;

function formatStats(label: string, s: UsageStats): string {
  return `${label.padEnd(8)} calls ${s.calls} (ok ${s.successfulCalls}, fail ${s.failedCalls}, no-usage ${s.callsWithoutUsage})\n` +
    `         in ${s.inputTokens}  out ${s.outputTokens}  total ${s.totalTokens}`;
}

function render(view: StateView): void {
  current = view;
  scene.draw(view.state);
  const { state, run, lastStep, usage } = view;
  $('status').textContent = [
    `Level ${state.level}: ${state.name}`,
    `Status: ${state.status}${state.failReason ? ` (${state.failReason})` : ''}${run.result ? ` | run: ${run.result}` : ''}`,
    `Tick: ${state.tick}   Model calls: ${run.modelCalls}/${run.maxModelCalls}   Adapter: ${view.adapter}`,
    `Events: ${state.events.join(' ') || '-'}`,
  ].join('\n');
  $('decision').textContent = lastStep
    ? [
        `Last step #${lastStep.index} [${lastStep.source}] action: ${lastStep.action ?? 'none'}`,
        lastStep.analysis ? `Analysis: ${lastStep.analysis}` : '',
        lastStep.prediction ? `Prediction: ${lastStep.prediction}` : '',
        lastStep.error ? `Error: ${lastStep.error}` : '',
      ].filter(Boolean).join('\n')
    : 'No steps yet.';
  $('usage').textContent = [
    'JEV usage (from API-reported data)',
    formatStats('Level 1', usage.byLevel['1']),
    formatStats('Level 2', usage.byLevel['2']),
    formatStats('Total', usage.total),
  ].join('\n');
  const active = run.endedAt === null && state.status === 'playing';
  ($('jevStep') as HTMLButtonElement).disabled = !active || autoRunning || run.modelCalls >= run.maxModelCalls;
  ($('jevAuto') as HTMLButtonElement).disabled = !active || autoRunning;
  ($('jevStop') as HTMLButtonElement).disabled = !autoRunning;
}

async function call(fn: () => Promise<StateView>): Promise<boolean> {
  if (requestInFlight) return false;
  requestInFlight = true;
  try {
    render(await fn());
    $('error').textContent = '';
    return true;
  } catch (error: unknown) {
    $('error').textContent = error instanceof Error ? error.message : String(error);
    return false;
  } finally {
    requestInFlight = false;
  }
}

async function runAuto(): Promise<void> {
  autoRunning = true;
  if (current) render(current);
  while (autoRunning && current && current.run.endedAt === null && current.state.status === 'playing') {
    const okStep = await call(api.jevStep);
    if (!okStep) break;
    await new Promise((r) => setTimeout(r, AUTO_DELAY_MS));
  }
  autoRunning = false;
  if (current) render(current);
}

const resetTo = (level?: LevelId): void => {
  autoRunning = false;
  void call(() => api.reset(level));
};

$('lvl1').addEventListener('click', () => resetTo(1));
$('lvl2').addEventListener('click', () => resetTo(2));
$('reset').addEventListener('click', () => resetTo());
$('jevStep').addEventListener('click', () => void call(api.jevStep));
$('jevAuto').addEventListener('click', () => void runAuto());
$('jevStop').addEventListener('click', () => {
  autoRunning = false;
});

const KEYS: Readonly<Record<string, Action>> = {
  ArrowLeft: 'MOVE_LEFT', a: 'MOVE_LEFT', ArrowRight: 'MOVE_RIGHT', d: 'MOVE_RIGHT', e: 'INTERACT', ' ': 'WAIT',
};

window.addEventListener('keydown', (ev) => {
  if (autoRunning) return;
  if (ev.key === 'r') return resetTo();
  const action = KEYS[ev.key];
  if (!action) return;
  ev.preventDefault();
  void call(() => api.manual(action));
});

void call(api.getState);
