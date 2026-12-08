import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyReply } from 'fastify';
import { ACTIONS, LEVEL_IDS, type Action, type ApiResponse, type LevelId, type StateView } from '../shared/types';
import { GameSession } from './game/session';
import type { JevAdapter } from './jev/adapter';
import { runJevStep } from './jev/agent';
import { buildReport, writeReport } from './report';
import { UsageStore } from './usage';

export interface AppOptions {
  readonly dataDir: string;
  readonly adapter: JevAdapter;
  /** Built client (dist/client). Served when it exists. */
  readonly staticDir?: string;
  readonly logger?: boolean;
}

interface ActionBody {
  mode: 'jev' | 'manual';
  action?: Action;
}

interface ResetBody {
  level?: LevelId;
}

const actionSchema = {
  body: {
    type: 'object',
    required: ['mode'],
    additionalProperties: false,
    properties: {
      mode: { type: 'string', enum: ['jev', 'manual'] },
      action: { type: 'string', enum: [...ACTIONS] },
    },
  },
} as const;

const resetSchema = {
  body: {
    type: ['object', 'null'],
    additionalProperties: false,
    properties: { level: { type: 'integer', enum: [...LEVEL_IDS] } },
  },
} as const;

const MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

function ok<T>(data: T): ApiResponse<T> {
  return { success: true, data, error: null };
}

function fail(reply: FastifyReply, status: number, error: string): FastifyReply {
  return reply.code(status).send({ success: false, data: null, error } satisfies ApiResponse<null>);
}

export function buildApp(options: AppOptions): FastifyInstance {
  const app = Fastify({ logger: options.logger ?? false });
  const { adapter, dataDir } = options;
  const usage = new UsageStore(dataDir);
  const session = new GameSession(dataDir, (_run, runs) => {
    // A failed report write must not turn an already-applied step into a 500
    // (the client could retry and spend another model call).
    try {
      const path = writeReport(dataDir, buildReport(adapter.name, usage.summary(), runs));
      app.log.info({ report: path }, 'Run ended, report written');
    } catch (error: unknown) {
      app.log.error({ err: error }, 'Failed to write report.json');
    }
  });
  let busy = false;

  const view = (): StateView => ({
    state: session.state,
    run: session.runInfo,
    lastStep: session.lastStep,
    usage: usage.summary(),
    adapter: adapter.name,
    busy,
  });

  app.setErrorHandler<FastifyError>((error, request, reply) => {
    if (error.validation) return fail(reply, 400, `Invalid request: ${error.message}`);
    request.log.error({ err: error }, 'Unhandled error');
    return fail(reply, 500, 'Internal server error.');
  });

  app.get('/api/state', async () => ok(view()));

  app.post<{ Body: ActionBody }>('/api/action', { schema: actionSchema }, async (request, reply) => {
    const { mode, action } = request.body;
    if (busy) return fail(reply, 409, 'A JEV decision is already in progress.');
    if (mode === 'manual') {
      if (!action) return fail(reply, 400, 'Manual mode requires "action".');
      if (!session.isActive()) return fail(reply, 409, 'Run is not active. Reset the level.');
      const step = session.applyAction(action, 'manual');
      return ok({ ...view(), step });
    }
    if (!session.canCallModel()) {
      return fail(reply, 409, 'Run is not active or the model-call budget is used up. Reset the level.');
    }
    busy = true;
    try {
      const step = await runJevStep({ session, adapter, usage });
      return ok({ ...view(), step });
    } finally {
      busy = false;
    }
  });

  app.post<{ Body: ResetBody | null }>('/api/reset', { schema: resetSchema }, async (request, reply) => {
    if (busy) return fail(reply, 409, 'A JEV decision is in progress; reset after it finishes.');
    session.reset(request.body?.level ?? session.state.level);
    return ok(view());
  });

  registerStatic(app, options.staticDir);
  return app;
}

/** Minimal static file serving for the built client, guarded against path traversal. */
function registerStatic(app: FastifyInstance, staticDir: string | undefined): void {
  const root = staticDir ? resolve(staticDir) : null;
  app.setNotFoundHandler((request, reply) => {
    if (!root || request.method !== 'GET' || request.url.startsWith('/api/') || !existsSync(root)) {
      return fail(reply, 404, 'Not found.');
    }
    let urlPath: string;
    try {
      urlPath = decodeURIComponent(request.url.split('?')[0]);
    } catch {
      return fail(reply, 400, 'Malformed URL.');
    }
    const candidate = resolve(join(root, urlPath));
    const insideRoot = candidate === root || candidate.startsWith(root + sep);
    const found = insideRoot && existsSync(candidate) && statSync(candidate).isFile();
    // Missing assets (paths with an extension) are a real 404, not the HTML page.
    if (!found && extname(urlPath) !== '') return fail(reply, 404, 'Not found.');
    const file = found ? candidate : join(root, 'index.html');
    if (!existsSync(file)) return fail(reply, 404, 'Client not built. Run "npm run build".');
    return reply.type(MIME[extname(file)] ?? 'application/octet-stream').send(readFileSync(file));
  });
}
