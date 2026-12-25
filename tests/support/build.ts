import { execFileSync } from 'node:child_process';
/** Tests run the same bundle that production runs. */
export default function setup() { execFileSync('node', ['scripts/build-api.mjs'], { stdio: 'pipe' }); execFileSync('npx', ['tsx', 'scripts/make-templates.ts'], { stdio: 'pipe' }); }
