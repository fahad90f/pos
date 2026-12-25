/** The seven synthetic rows of the Examples sheet, in template column order. */
export const EXAMPLE_ROWS: string[][] = [
  ['TEE-01', 'Everyday Tee', 'TEE-BLK-M', '0000001001', 'Black', 'M', 'Cotton', 'Regular', '1590', '950', '12', '4', 'Apparel', 'Field', 'ACTIVE'],
  ['TEE-01', 'Everyday Tee', 'TEE-BLK-L', '0000001002', 'Black', 'L', 'Cotton', 'Regular', '1690', '1000', '8', '4', 'Apparel', 'Field', 'ACTIVE'],
  ['TEE-01', 'Everyday Tee', 'TEE-NVY-M', '0000001003', 'Navy', 'M', 'Cotton', 'Regular', '1650', '970', '5', '4', 'Apparel', 'Field', 'ACTIVE'],
  ['TEE-01', 'Everyday Tee', 'TEE-NVY-XL', '0000001004', 'Navy', 'XL', 'Cotton', 'Regular', '1850', '1150', '0', '4', 'Apparel', 'Field', 'ACTIVE'],
  ['FLASK-01', 'Trail Flask', 'FLASK-SAGE', '0000002001', 'Sage', '', 'Steel', '', '2550', '1660', '6', '2', 'Drinkware', 'Trail', 'ACTIVE'],
  ['FLASK-01', 'Trail Flask', 'FLASK-BLK', '0000002002', 'Black', '', 'Steel', '', '2450', '1550', '4', '2', 'Drinkware', 'Trail', 'ACTIVE'],
  ['TOTE-01', 'Canvas Tote', 'TOTE-STD', '', '', '', '', '', '450', '220', '10', '3', 'Bags', 'Field', 'ACTIVE'],
];
const COLORS = 'Black, Navy, White, Charcoal, Silver, Grey, Cream, Ivory, Sand, Camel, Tan, Brown, Chocolate, Olive, Khaki, Sage, Forest, Mint, Teal, Aqua, Sky, Blue, Cobalt, Indigo, Purple, Lilac, Violet, Plum, Wine, Red, Rose, Pink, Coral, Rust, Orange, Peach, Gold, Yellow, Lemon, Mustard'.split(', ');
const SIZES = ['XXS', 'XS', 'S', 'M', 'L', 'XL', '2XL', '3XL', '4XL', '5XL']; const MATERIALS = ['Cotton', 'Linen', 'Jersey', 'Modal', 'Bamboo']; const FITS = ['Regular', 'Slim', 'Relaxed', 'Boxy', 'Longline'];
/** The 10,000-row load file, one T-shirt in every combination. For test stores only. */
export function loadTestRows(code = 'TEST-TEE', prefix = 'TEST', bc = 'BC'): string[][] {
  const out: string[][] = []; let n = 0;
  COLORS.forEach((color, c) => SIZES.forEach((size, s) => MATERIALS.forEach((mat, m) => FITS.forEach((fit, f) => { n++; out.push([code, 'Test Tee', `${prefix}-${String(n).padStart(5, '0')}`, `${bc}${String(n).padStart(8, '0')}`, color, size, mat, fit, String(1500 + 5 * c + 25 * s + 150 * m + 75 * f), String(800 + 10 * s + 100 * m + 25 * f), String((n - 1) % 10), '2', 'Apparel', 'Test Store', 'ACTIVE']); }))));
  return out;
}
export const csvText = (headers: readonly string[], rows: string[][]) => `${[headers.join(','), ...rows.map((r) => r.map((x) => (/[",\r\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x)).join(','))].join('\r\n')}\r\n`;
