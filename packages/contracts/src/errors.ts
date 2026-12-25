export interface FieldIssue { path: string; message: string }
export interface ApiErrorBody { code: string; message: string; requestId?: string; fields?: FieldIssue[]; details?: unknown }

/** A failure that is safe to show to the person using the app. */
export class AppError extends Error {
  status: number; code: string; fields?: FieldIssue[]; details?: unknown;
  constructor(status: number, code: string, message: string, extra: { fields?: FieldIssue[]; details?: unknown } = {}) {
    super(message);
    this.status = status; this.code = code; this.fields = extra.fields; this.details = extra.details;
  }
}
export const notFound = (what: string) => new AppError(404, 'NOT_FOUND', `${what} was not found.`);
export const conflict = (code: string, message: string, details?: unknown) => new AppError(409, code, message, { details });
export const invalid = (path: string, message: string) => new AppError(422, 'VALIDATION', message, { fields: [{ path, message }] });
export const denied = (message = 'You do not have permission to do this.') => new AppError(403, 'FORBIDDEN', message);
