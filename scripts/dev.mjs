// Starts the Fastify server (tsx watch) and the Vite dev server together.
import { spawn } from 'node:child_process';

const children = [
  spawn('npm', ['run', 'dev:server'], { stdio: 'inherit', shell: true }),
  spawn('npm', ['run', 'dev:client'], { stdio: 'inherit', shell: true }),
];

const stopAll = () => children.forEach((c) => c.kill());
children.forEach((c) =>
  c.on('exit', (code) => {
    if (code) process.stderr.write(`A dev process exited with code ${code}; stopping.\n`);
    stopAll();
    process.exit(code ?? 0);
  }),
);
process.on('SIGINT', stopAll);
process.on('SIGTERM', stopAll);
