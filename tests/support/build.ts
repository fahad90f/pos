import { execFileSync } from 'node:child_process';
/** The acceptance tests start the built server, so build it once first. */
export default function setup() { execFileSync('node', ['scripts/build-api.mjs'], { stdio: 'pipe' }); }
