import { spawn } from 'node:child_process';

const procs = [
  spawn('npx', ['tsx', 'watch', 'server/index.ts'], { stdio: 'inherit' }),
  spawn('npx', ['vite'], { stdio: 'inherit' })
];
const stop = () => { for (const p of procs) { try { p.kill('SIGTERM'); } catch {} } process.exit(0); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { if (code !== 0 && code !== null) { stop(); process.exitCode = code; } });
