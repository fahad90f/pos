import { spawn } from 'node:child_process';

// API on 8080 with restart on change, web on 5173 with hot reload. Development data lives in its own folder.
const env = { ...process.env, POS_DATA_DIR: process.env.POS_DATA_DIR ?? './data/dev', POS_ALLOW_HTTP: '1', POS_PUBLIC_ORIGIN: process.env.POS_PUBLIC_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080' };
const kids = [spawn('npx', ['tsx', 'watch', '--clear-screen=false', 'apps/api/src/server.ts'], { stdio: 'inherit', env }), spawn('npx', ['vite', '--config', 'apps/web/vite.config.ts'], { stdio: 'inherit', env })];
const stop = () => kids.forEach((k) => k.kill('SIGTERM')); process.on('SIGINT', stop); process.on('SIGTERM', stop); kids.forEach((k) => k.on('exit', stop));
