export type AftersalesErrorCode =
  | "UNKNOWN"
  | "INVALID_STATE"
  | "INVALID_INPUT"
  | "NOT_ALLOWED"
  | "WINDOW_EXPIRED"
  | "NOT_RETURNABLE"
  | "REFUND_EXCEEDS_ORDER"
  | "SELLER_RECOVERY_REQUIRED"
  | "AI_CANNOT_DECIDE"
  | "ABOVE_AUTHORITY"
  | "SAME_PERSON"
  | "NO_EVIDENCE"
  | "APPEAL_WINDOW_CLOSED"
  | "APPEAL_NOT_ALLOWED"
  | "NOT_FINAL";

export interface Failure {
  ok: false;
  code: AftersalesErrorCode;
  message: string;
}

export function fail(code: AftersalesErrorCode, message: string): Failure {
  return { ok: false, code, message };
}
