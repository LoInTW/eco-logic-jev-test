import { ACTIONS, type Action } from '../../shared/types';
import { SOLUTIONS } from '../game/levels';
import type { JevAdapter, JevRequest, JevResponse } from './adapter';

/**
 * Offline, deterministic stand-in for JEV so the whole pipeline can be exercised
 * without network access or an API key. It replays the known solution by tick.
 *
 * It is NOT a model: it reports `usage: null`, so no token numbers are ever invented.
 */
export class MockJevAdapter implements JevAdapter {
  readonly name = 'mock';

  async complete(request: JevRequest): Promise<JevResponse> {
    const { level, tick } = request.state;
    if ((level !== 1 && level !== 2) || typeof tick !== 'number') {
      throw new Error('Mock adapter: state.level / state.tick missing.');
    }
    const next = SOLUTIONS[level][tick];
    const action: Action = next && (ACTIONS as readonly string[]).includes(next) ? (next as Action) : 'WAIT';
    const answer = (choice: string) => ({ type: 'choice', choice, confidence: 1 });
    return {
      answers: {
        factor: answer(level === 1 ? 'WATER_LEVEL' : 'FIRE_AND_ICE'),
        prediction: answer('NO_CHANGE'),
        action: answer(action),
      },
      usage: null,
      model: 'mock',
    };
  }
}
