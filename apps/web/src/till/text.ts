import type { VariantBrief } from '@pos/contracts';
import { qty } from '../lib/format.ts';

export const qtyScaleHint = (v: Pick<VariantBrief, 'scale' | 'step' | 'unit' | 'available'>) => `${qty(v.available, v.scale)}${v.unit === 'piece' ? '' : ` ${v.unit}`} in stock${v.scale ? `. Sold in steps of ${qty(v.step, v.scale)}` : ''}`;
