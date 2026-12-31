import { spawnSync } from 'node:child_process';
import { stripVTControlCharacters } from 'node:util';
/** Runs a command and repeats the lines that matter as notes on the GitHub check, where they can be read without opening the log. */
const [title, cmd, ...args] = process.argv.slice(2); const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024 }); const text = `${r.stdout ?? ''}${r.stderr ?? ''}`; process.stdout.write(text);
const lines = stripVTControlCharacters(text).split('\n').map((x) => x.trimEnd()).filter((x) => /✓|✗|×|Tests |Error|FAIL|passed|failed/.test(x)); const esc = (x) => x.replaceAll('%', '%25').replaceAll('\r', '').replaceAll('\n', '%0A');
process.stdout.write(`\n::${r.status ? 'error' : 'notice'} title=${title}::${esc(lines.slice(-60).join('\n').slice(0, 60_000))}\n`); process.exit(r.status ?? 1);
