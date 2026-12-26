import { ONLINE_VIA, VIA, type OnlineViaT } from '@pos/contracts';
import { Field } from './fields.tsx';
import { Segments } from './kit.tsx';

export const VIAS = ONLINE_VIA.map((v): [OnlineViaT, string] => [v, VIA[v]]);
/** Cash or one of the online ways, in one row. */
export type PaidBy = 'CASH' | OnlineViaT;
export const PaidBySegments = ({ value, onChange, label }: { value: PaidBy; onChange: (v: PaidBy) => void; label: string }) => <Segments label={label} value={value} onChange={onChange} options={[['CASH', 'Cash'], ...VIAS]} />;
export const RefField = ({ value, onChange }: { value: string; onChange: (v: string) => void }) => <Field label="Transaction ID (optional)" hint="From the payment message. It is printed on the slip.">{(p) => <input {...p} className="input" autoComplete="off" maxLength={60} value={value} onChange={(e) => onChange(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.preventDefault(); }} />}</Field>;
/** Which wallet or bank it went to, and its transaction ID. */
export function OnlineFields({ via, onVia, refNo, onRef }: { via: OnlineViaT; onVia: (v: OnlineViaT) => void; refNo: string; onRef: (v: string) => void }) {
  return <><Segments label="Sent with" value={via} onChange={onVia} options={VIAS} /><p className="text-soft">Check your own account first. A screenshot can be fake.</p><RefField value={refNo} onChange={onRef} /></>;
}
