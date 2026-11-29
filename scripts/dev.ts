import { spawn } from 'node:child_process';
import { voiceAvailable } from '../server/config.ts';

const web = [
  spawn(process.execPath, ['--env-file-if-exists=.env', '--watch', 'server/index.ts'], { stdio: 'inherit' }),
  spawn(process.execPath, ['node_modules/vite/bin/vite.js'], { stdio: 'inherit' }),
];
const worker = voiceAvailable() && !process.argv.includes('--web-only')
  ? spawn(process.execPath, ['agent/index.ts', 'start', '--log-level', 'warn'], { stdio: 'inherit' })
  : undefined;
let stopping = false;
function stop(signal: NodeJS.Signals) {
  if (stopping) return;
  stopping = true;
  for (const child of [...web, worker]) {
    if (child && child.exitCode === null && !child.signalCode) child.kill(signal);
  }
}
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => stop(signal));
}
for (const child of web) {
  child.on('exit', code => {
    if (code) process.exitCode = code;
    stop('SIGTERM');
  });
}
worker?.on('exit', () => {
  if (!stopping) console.error('The voice worker stopped. The app is still running. Use npm run agent to restart voice.');
});
