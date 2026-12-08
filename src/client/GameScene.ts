import Phaser from 'phaser';
import type { GameState } from '../shared/types';
import { TILE, generateTextures } from './textures';

/** Pure renderer: draws whatever state it is given. All game logic lives on the server. */
export class GameScene extends Phaser.Scene {
  private layer: Phaser.GameObjects.Container | null = null;
  private pending: GameState | null = null;

  constructor() {
    super('game');
  }

  create(): void {
    generateTextures(this);
    this.layer = this.add.container(0, 0);
    if (this.pending) this.draw(this.pending);
  }

  draw(state: GameState): void {
    if (!this.layer) {
      this.pending = state;
      return;
    }
    this.layer.removeAll(true);
    const put = (key: string, x: number, y: number): void => {
      this.layer?.add(this.add.image(x * TILE, y * TILE, key).setOrigin(0));
    };

    state.terrain.forEach((row, y) => [...row].forEach((ch, x) => put(ch === '#' ? 'wall' : 'air', x, y)));
    if (state.pool && state.waterTop !== null) {
      for (let y = state.waterTop; y <= state.pool.bottom; y += 1) {
        for (let x = state.pool.x0; x <= state.pool.x1; x += 1) put('water', x, y);
      }
    }
    put('exit', state.exit.x, state.exit.y);
    if (state.valve) put(state.valve.open ? 'valveOpen' : 'valveClosed', state.valve.x, state.valve.y);
    if (state.fire) put(state.fire.lit ? 'fireLit' : 'fireUnlit', state.fire.x, state.fire.y);
    state.ices.forEach((i) => put('ice', i.x, i.y));
    state.crates.forEach((c) => put('crate', c.x, c.y));
    if (state.status !== 'failed') put('player', state.player.x, state.player.y);
  }
}
