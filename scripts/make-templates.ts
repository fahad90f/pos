import fs from 'node:fs/promises';
import { TEMPLATE_HEADERS } from '../packages/domain/src/index.ts';
import { runTask } from '../apps/api/src/io-worker.ts';
import { EXAMPLE_ROWS, csvText, loadTestRows } from '../apps/api/src/services/examples.ts';

await fs.mkdir('templates', { recursive: true });
await fs.writeFile('templates/POS-Product-Import.xlsx', (await runTask({ task: 'template', headers: [...TEMPLATE_HEADERS], examples: EXAMPLE_ROWS })) as Buffer);
await fs.writeFile('templates/POS-Product-Import.csv', `\ufeff${csvText(TEMPLATE_HEADERS, [])}`); await fs.writeFile('templates/POS-Examples.csv', `\ufeff${csvText(TEMPLATE_HEADERS, EXAMPLE_ROWS)}`);
await fs.writeFile('templates/POS-Test-10000-Variants.csv', csvText(TEMPLATE_HEADERS, loadTestRows())); process.stdout.write(`Templates written: ${(await fs.readdir('templates')).join(', ')}\n`);
