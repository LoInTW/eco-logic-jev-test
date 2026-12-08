import { resolve } from 'node:path';
import { buildApp } from './app';
import { loadConfig } from './config';

async function main(): Promise<void> {
  const config = loadConfig();
  const app = buildApp({
    dataDir: config.dataDir,
    adapter: config.adapter,
    staticDir: resolve('dist/client'),
    logger: true,
  });
  if (config.adapter.name === 'mock') {
    app.log.warn('JEV_ADAPTER=mock: using the offline scripted adapter. Set JEV_ADAPTER=http to call the real JEV API.');
  }
  await app.listen({ port: config.port, host: '127.0.0.1' });
}

main().catch((error: unknown) => {
  process.stderr.write(`Failed to start server: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exit(1);
});
