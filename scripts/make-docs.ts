/*
 * Writes the reference documents from the code itself, so they cannot drift:
 *   docs/openapi.json, docs/API.md, docs/DATA-DICTIONARY.md and docs/samples/.
 * It runs the built program on a throwaway store and records real answers as examples.
 *   npm run build && npm run docs
 */
import fs from 'node:fs';
import path from 'node:path';
import { z, type ZodType } from 'zod';
import { APPEND_ONLY, SCHEMA_VERSION, TABLES, type TableName } from '@pos/contracts';
import { Server, uid, type Client } from '../tests/support/server.ts';

const out = (name: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(path.join('docs', name)), { recursive: true }); fs.writeFileSync(path.join('docs', name), text); console.log(`docs/${name}  ${fs.statSync(path.join('docs', name)).size} bytes`); };
const PRIVATE = /^(csrf|dataDir|keyFile|copyDir)$/;
const short = (x: unknown): unknown => (Array.isArray(x) ? x.slice(0, 2).map(short) : x && typeof x === 'object' ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, PRIVATE.test(k) && v ? '(value)' : short(v)])) : x);

// ---------------------------------------------------------------- data dictionary
const ABOUT: Record<TableName, string> = {
  settings: 'One record with the store details, receipt, tax, discount, return, shift, scanner, shortcut, security, catalog, price list, unit and backup settings.',
  locations: 'Places that hold stock. `MAIN` always exists.', registers: 'Tills. Each belongs to one location.', users: 'Staff accounts. Passwords, PINs and recovery codes are stored only as Argon2id hashes. The two-step secret (`mfa.secret`) has to be readable, so protect the data folder.',
  sessions: 'Open sign-ins. `id` is a SHA-256 digest of the cookie; the cookie value itself is never stored.', categories: 'Product categories.', brands: 'Product brands.',
  attributes: 'Options that tell items apart, such as color or size, with their values and swatches. New options need no code change.', products: 'Product families. `code` is the parent code in the import file.',
  variants: 'Sellable items. `comboKey` makes each combination of options unique inside a product. `priceSource` says whether the price is the item’s own or follows base price plus surcharges. `retired` holds old SKUs that still scan.',
  promotions: 'Automatic offers and coupons.', balances: 'Current stock per item and location: quantity `q` and carrying value `v` for each state. `stockVersion` rises with every movement and protects counts.',
  movements: 'The stock ledger. Balances always equal the sum of the movements.', serials: 'Units tracked by serial number.', lots: 'Batches with an expiry date.',
  sales: 'Issued receipts. Names, prices, tax, costs and store details are copied in, so later changes never alter a receipt.', returns: 'Return notes linked to the lines of the original sale.', exchanges: 'Links a return and its replacement sale. Only the difference is settled: through the drawer, online or on the khata.',
  prints: 'One entry for each time a receipt was printed. Copy numbers come from here.', holds: 'Parked carts. They do not reserve stock.', shifts: 'Register shifts from opening cash to the counted close.', drawer: 'Every change of drawer cash. Expected cash is their sum.',
  expenses: 'Business expenses. Corrected with a linked reversal, never edited.', customers: 'Customer records. Anonymizing keeps receipts and removes personal details.', receivables: 'The khata: every change to what a customer owes, with the document it came from. A balance is their sum. Corrected with a linked reversal, never edited.', suppliers: 'Suppliers.', purchaseOrders: 'Orders to suppliers with accepted and rejected quantities per line.',
  goodsReceipts: 'Deliveries. Freight is shared over the accepted units and becomes part of their cost.', supplierReturns: 'Stock sent back to a supplier.', transfers: 'Stock moving between locations. It is in transit until received.', counts: 'Stock counts with the stock version seen when each item was counted.',
  imports: 'Committed import batches with the file digest that blocks a second run.', importUndo: 'What is needed to reverse an import safely.', importMappings: 'Saved column mappings.', media: 'Re-encoded product images and logos. The files are in `private-media/`.', audit: 'Who did what and when. Secrets are never included.',
  counters: 'Last number used for receipts, returns and other documents.', idempotency: 'The result stored for each request key, so a repeated request returns the first result.',
  devices: 'Windows PCs that keep their own copy of this shop. Only a digest of each PC’s key is stored. `taken` says how much of what the PC recorded has arrived.', link: 'Only on such a PC: the shop it belongs to and how far the two copies agree.',
};
const typeName = (s: any): string => {
  if (!s || typeof s !== 'object') return 'any'; if (s.const !== undefined) return `\`${s.const}\``; if (s.enum) return s.enum.map((e: unknown) => `\`${e}\``).join(', ');
  if (s.anyOf) return s.anyOf.map(typeName).join(' or '); if (s.type === 'array') return `list of ${s.items?.type === 'object' ? `{ ${Object.keys(s.items.properties ?? {}).join(', ')} }` : typeName(s.items)}`;
  if (s.type === 'object') return s.properties ? `{ ${Object.keys(s.properties).join(', ')} }` : 'map'; return s.type === 'null' ? 'empty' : Array.isArray(s.type) ? s.type.join(' or ') : (s.type ?? 'any');
};
const FIELD: [RegExp, string][] = [[/^id$/, 'Permanent ID'], [/^number$/, 'Number people see on paper'], [/^lookup$/, 'Random code in the receipt’s QR code'], [/^(docId|docNo|docType)$/, 'The document that caused it'], [/^reason$/, 'Why, as typed by the person'], [/^active$/, 'Off hides it without deleting history'], [/^status$/, 'Current step; see STATES.md'], [/^lines$/, 'Its items'], [/^(totals)$/, 'Gross, discount, net, tax and total'], [/^(approvals)$/, 'Admin approvals used'], [/^mode$/, 'How it was applied'], [/^createdAt$/, 'When it was created (UTC)'], [/^updatedAt$/, 'Last change (UTC)'], [/^version$/, 'Rises with every change; edits must name the version they saw'], [/^at$/, 'When it was posted (UTC)'], [/^businessDate$/, 'Trading day in the store’s time zone'], [/^offset$/, 'UTC offset of the store at that moment'], [/^actorId$/, 'Who did it'], [/^actorName$/, 'Their name at that moment'], [/Minor$/, 'Money in minor units (paisa)'], [/Bps$/, 'Hundredths of a percent; 1000 is 10%'], [/^qty$/, 'Quantity in the smallest step of the unit'], [/Norm$/, 'Folded copy used to keep names unique'], [/^scale$/, 'Decimals in the quantity'], [/^(\w+)Ids?$/, 'Refers to the $1'], [/^(\w+)Name$/, 'Name of the $1 at that moment']];
const meaning = (k: string) => { const f = FIELD.find(([r]) => r.test(k)); return !f ? '' : !f[1].includes('$1') ? f[1] : k.replace(f[0], f[1]).replace(/(?<=the )[a-z]+[A-Z]\w*/, (w) => w.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`)); };
function dictionary() {
  const rows = (Object.keys(TABLES) as TableName[]).map((t) => {
    const j = z.toJSONSchema(TABLES[t] as unknown as ZodType, { unrepresentable: 'any', io: 'output' }) as any;
    return `### ${t}\n\n${ABOUT[t]}${APPEND_ONLY.has(t) ? ' **Never changed or removed once written.**' : ''}\n\n| Field | Type | Meaning |\n| --- | --- | --- |\n${Object.entries(j.properties as Record<string, unknown>).map(([k, v]) => `| \`${k}\` | ${typeName(v).replaceAll('|', '\\|')} | ${meaning(k)} |`).join('\n')}\n`;
  });
  return `# Data dictionary\n\nDictionary version ${SCHEMA_VERSION}, matching \`schema: ${SCHEMA_VERSION}\` in every commit file. Generated from \`packages/contracts/src/records.ts\` by \`npm run docs\`; do not edit by hand. Every record is checked against these schemas before it is written and again when it is read back.\n\n${fs.readFileSync('scripts/data-notes.md', 'utf8').trim()}\n\n## Records\n\n${rows.join('\n')}`;
}

// ---------------------------------------------------------------- examples from a running store
const examples = new Map<string, unknown>();
const s = new Server(); await s.start({ POS_TEST_MODE: '0' });
try {
  const a = await s.setup();
  const show = async (c: Client, method: string, route: string, url: string, body?: unknown, key?: string) => { const r = await c.call(method, url, body, key ? { key } : {}); if (r.status !== 200) throw new Error(`${method} ${url}: ${r.status} ${JSON.stringify(r.body)}`); examples.set(`${method} ${route}`, { status: 200, body: short(r.body) }); return r.body; };
  const refuse = async (name: string, status: number, r: Promise<any>) => { const x = await r; if (x.status !== status) throw new Error(`${name}: expected ${status}, got ${x.status}`); examples.set(`error ${name}`, { status, body: short(x.body) }); };
  await a.import('examples.csv', fs.readFileSync('templates/POS-Examples.csv'));
  const st = await a.ok(a.get('/settings')); await a.ok(a.patch('/settings', { store: { ...st.store, returnPolicy: 'Return within 14 days with this receipt.', registrationFields: [] }, receipt: { ...st.receipt, footer: 'Thank you for shopping with us.' }, expectedVersion: st.version }));
  await show(a, 'GET', '/auth/me', '/auth/me'); const tee = await show(a, 'GET', '/catalog/resolve', '/catalog/resolve?code=TEE-BLK-M'); await show(a, 'GET', '/catalog/search', '/catalog/search?q=tee%20black'); await show(a, 'GET', '/products/:id/options', `/products/${tee.productId}/options`); const full = await show(a, 'GET', '/variants/:id', `/variants/${tee.id}`);
  const shift = await show(a, 'POST', '/shifts/open', '/shifts/open', { registerId: 'reg_01', openingMinor: 500_000 }, uid()); const flask = await a.scan('FLASK-SAGE'); const tote = await a.scan('TOTE-STD');
  const cart = a.cart([{ variantId: tee.id }]); const q = await show(a, 'POST', '/quotes', '/quotes', { cart }); const key = uid(); const saleBody = { quoteId: q.quoteId, registerId: 'reg_01', shiftId: shift.id, cashReceivedMinor: 200_000 };
  const first = await show(a, 'POST', '/sales', '/sales', saleBody, key); await show(a, 'GET', '/operations/:key', `/operations/${key}?op=sale`); await refuse('409 key used again for something else', 409, a.call('POST', '/sales', { ...saleBody, cashReceivedMinor: 300_000 }, { key }));
  await refuse('422 unknown field value', 422, a.post('/shifts/open', { registerId: 'reg_01', openingMinor: -5 }, uid())); await refuse('401 not signed in', 401, s.client().get('/auth/me')); await s.addCashier(a, 'cash1'); const c = s.client(); await c.login('cash1'); await refuse('403 not allowed', 403, c.get('/dashboard'));
  await refuse('409 edited by someone else', 409, a.patch(`/variants/${tee.id}`, { priceMinor: 160_000, expectedVersion: full.version + 7 }));
  const big = (await a.ok(a.sell(a.cart([{ variantId: tee.id, qty: 2, discount: { type: 'PERCENT', value: 1000 } }, { variantId: flask.id }, { variantId: tote.id, qty: 3, note: 'Gift wrap' }], { reason: 'Regular customer' }), shift.id, { cashReceivedMinor: 1_000_000 }))).receipt; await show(a, 'GET', '/sales/:id/receipt', `/sales/${big.id}/receipt`); await show(a, 'GET', '/sales', '/sales');
  const ret = [{ saleLineId: big.lines[0].id, qty: 1, disposition: 'sellable' }]; await show(a, 'POST', '/returns/quote', '/returns/quote', { saleId: big.id, lines: ret }); await show(a, 'POST', '/returns', '/returns', { saleId: big.id, lines: ret, reason: 'Wrong size', registerId: 'reg_01', shiftId: shift.id, approvalIds: [] }, uid());
  const xl = await a.scan('TEE-NVY-XL').catch(() => null); void xl; const q2 = await a.ok(a.post('/quotes', { cart: a.cart([{ variantId: flask.id }]) })); const ex = await show(a, 'POST', '/exchanges', '/exchanges', { saleId: first.receipt.id, lines: [{ saleLineId: first.receipt.lines[0].id, qty: 1, disposition: 'sellable' }], reason: 'Exchange for a flask', registerId: 'reg_01', shiftId: shift.id, approvalIds: [], quoteId: q2.quoteId }, uid());
  await show(a, 'POST', '/shifts/:id/movements', `/shifts/${shift.id}/movements`, { type: 'PAID_OUT', amountMinor: 50_000, reason: 'Tea and water' }, uid()); await show(a, 'GET', '/dashboard', '/dashboard'); await show(a, 'GET', '/reports/:name', '/reports/sales'); await show(a, 'GET', '/audit', '/audit?pageSize=10'); await show(a, 'GET', '/system', '/system');
  const pdf = async (name: string, id: string, width: string) => { const r = await fetch(`${s.base}/api/v1/sales/${id}/receipt.pdf?width=${width}`, { headers: { cookie: a.cookie } }); if (!r.ok) throw new Error(`receipt ${width}: ${r.status}`); out(`samples/${name}.pdf`, Buffer.from(await r.arrayBuffer())); };
  await pdf('receipt-80mm', big.id, '80'); await pdf('receipt-58mm', big.id, '58'); await pdf('receipt-A4', big.id, 'A4'); await pdf('receipt-exchange-80mm', ex.receipt.id, '80');

  // ---------------------------------------------------------------- API description
  const api = await a.ok(a.get('/openapi.json')); api.info.description = 'Money is an integer number of minor units (paisa). Quantities are integers scaled by the unit. Conventions, errors and permissions are explained in docs/API.md. Generated by `npm run docs`.';
  for (const [k, e] of examples) { const [method, route] = k.split(' '); if (method === 'error') continue; const op = api.paths[`/api/v1${route!.replace(/:(\w+)/g, '{$1}')}`]?.[method!.toLowerCase()]; if (!op) throw new Error(`No route for the example ${k}`); op.responses[200] = { description: 'Success', content: { 'application/json': { example: (e as any).body } } }; }
  out('openapi.json', `${JSON.stringify(api, null, 1)}\n`);
  const codes = new Map<string, number>(); const files = fs.globSync('{apps/api/src,packages/domain/src,packages/contracts/src,packages/storage-json/src}/**/*.ts'); for (const f of files) { const t = fs.readFileSync(f, 'utf8'); for (const m of t.matchAll(/new AppError\(\s*(\d{3}),\s*'([A-Z_]+)'/g)) codes.set(m[2]!, Number(m[1])); for (const m of t.matchAll(/\bconflict\(\s*'([A-Z_]+)'/g)) codes.set(m[1]!, 409); }
  const ops = Object.entries(api.paths as Record<string, Record<string, any>>).flatMap(([p, ms]) => Object.entries(ms).map(([m, o]) => ({ m: m.toUpperCase(), p: p.replace('/api/v1', ''), o })));
  const groups = [...new Set(ops.map((x) => x.o.tags[0] as string))].sort(); const by = new Map<number, string[]>(); for (const [c2, n] of [...codes].sort()) by.set(n, [...(by.get(n) ?? []), c2]);
  out('API.md', `# API\n\n${ops.length} operations under \`/api/v1\`. Full request schemas and recorded answers are in [openapi.json](openapi.json); a signed-in admin can also read it at \`/api/v1/openapi.json\`. Generated by \`npm run docs\`.\n\n${fs.readFileSync('scripts/api-notes.md', 'utf8').trim()}\n\n### Codes\n\n| Status | Codes |\n| --- | --- |\n${[...by].sort((x, y) => x[0] - y[0]).map(([n, c2]) => `| ${n} | ${c2.map((x) => `\`${x}\``).join(', ')} |`).join('\n')}\n\n### Recorded refusals\n\n${[...examples].filter(([k]) => k.startsWith('error ')).map(([k, e]) => `${k.slice(6)}:\n\n\`\`\`json\n${JSON.stringify((e as any).body, null, 2)}\n\`\`\``).join('\n\n')}\n\n## Operations\n\n"Key" means the request must carry an \`Idempotency-Key\`. "Password" means the password must have been given in the last ten minutes.\n\n${groups.map((g) => `### ${g}\n\n| Request | What it does | Permission |\n| --- | --- | --- |\n${ops.filter((x) => x.o.tags[0] === g).map((x) => `| \`${x.m} ${x.p}\` | ${x.o.summary}${x.o.parameters.some((y: any) => y.name === 'Idempotency-Key' && y.required) ? ' (Key)' : ''}${x.o['x-recent-password'] ? ' (Password)' : ''} | ${x.o['x-permission']} |`).join('\n')}`).join('\n\n')}\n`);
  out('DATA-DICTIONARY.md', dictionary());
} finally { await s.destroy(); }
