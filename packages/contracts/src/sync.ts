import { z } from 'zod';
import { Place, TABLES, type PlaceRec, type TableName } from './records.ts';

/*
 * How a Windows PC and the shop's website keep one shop between them. The PC asks, the website answers. Bodies are gzipped JSON.
 * Raise the number when an older partner could no longer understand the newer one.
 */
export const SYNC_PROTOCOL = 1;
export const TABLE_NAMES = Object.keys(TABLES) as TableName[];
const table = z.enum(TABLE_NAMES as [TableName, ...TableName[]]);
const seq = z.number().int().nonnegative();
/** One change made on the PC: the record before it, if there was one, and after it. */
export const StepIn = z.object({ t: table, id: z.string().min(1).max(200), b: z.unknown().optional(), r: z.unknown() });
/** Where the next part of a long answer starts. `to` stays the same until the last part. */
export const PageMark = z.object({ kind: z.enum(['changes', 'all']), to: seq, n: seq, t: table.optional() });
export const SyncAsk = z.object({
  protocol: z.number().int().min(1), app: z.string().max(40),
  /** The last entry of the shop that the PC knows. 0 asks for everything. */ known: z.object({ seq, sum: z.string().max(64) }),
  page: PageMark.nullable(), send: z.object({ from: Place, to: Place, steps: z.array(StepIn).max(20_000) }).nullable(),
});
export type SyncAsk = z.infer<typeof SyncAsk>;
export type PageMark = z.infer<typeof PageMark>;
export interface SyncAnswer {
  protocol: number; /** The website's clock. */ at: string; kind: 'changes' | 'all'; /** The records are as they were at this entry or later. */ to: number; sum: string;
  /** How much of the PC's own entries these records already contain. */ taken: PlaceRec;
  records: { t: TableName; id: string; r: unknown }[]; next: PageMark | null;
}
export const LinkAsk = z.object({ protocol: z.number().int().min(1), app: z.string().max(40), code: z.string().trim().min(6).max(20), name: z.string().trim().min(1, 'Give this PC a name.').max(60), start: Place });
export type LinkAsk = z.infer<typeof LinkAsk>;
export interface LinkAnswer { deviceId: string; key: string; code: string; name: string; registerId: string; storeName: string }

/** How the PC stands with the website. */
export type LinkPhase = 'copying' | 'ok' | 'offline' | 'stopped';
export interface LinkStatus {
  site: string; code: string; name: string; registerName: string; phase: LinkPhase; /** Whether the two exchange by themselves, or only when asked to. */ auto: boolean; /** Why it is offline or stopped, in plain words. */ message: string;
  /** Entries recorded here that the website does not have yet. */ waiting: number; /** Since when the oldest of them has been waiting. */ waitingSince: string | null;
  /** The last time both sides were known to be the same. */ lastAt: string | null; /** Minutes this PC's clock is ahead (or behind, below zero), when that is enough to matter. */ clockMinutes: number;
}
export interface DeviceView { id: string; name: string; code: string; registerName: string; active: boolean; sentAt: string | null; seenAt: string; app: string; createdAt: string; shiftOpen: boolean }
