/** A user's Linear OAuth tokens. */
export interface LinearTokens {
  accessToken: string;
  refreshToken: string | null;
  /** Epoch milliseconds, or null when Linear did not say. */
  expiresAt: number | null;
}

/** A company closure or one person's time off, shared by the whole team. Without `assigneeName` it is company-wide. */
export interface DayOff {
  id: string;
  label: string;
  /** `YYYY-MM-DD`, inclusive. */
  startDate: string;
  /** `YYYY-MM-DD`, inclusive; equal to `startDate` for a single day. */
  endDate: string;
  assigneeName: string | null;
}

export type DayOffInput = Omit<DayOff, 'id'>;

export interface AddDayOffOptions {
  maxEntries?: number;
}

/** Thrown by Store.addDayOff when `maxEntries` would be exceeded. */
export class DaysOffLimitError extends Error {
  constructor(maxEntries: number) {
    super(`the calendar is full (${String(maxEntries)} entries); remove some first`);
    this.name = 'DaysOffLimitError';
  }
}

export interface ClearTokensExpected {
  refreshToken?: string | null;
  accessToken?: string;
}

export interface TokenRecord {
  tokens: LinearTokens;
  /** Identifies a single OAuth connection; preserved across token refreshes and rotated on reconnect. */
  grantId: string | null;
}

/**
 * Persistence for Linear tokens (per user; `sub` is the user's stable identity)
 * and the days off calendar (shared by everyone).
 */
export interface Store {
  getTokens(sub: string): Promise<LinearTokens | null>;
  getTokenRecord(sub: string): Promise<TokenRecord | null>;
  saveTokens(sub: string, email: string, tokens: LinearTokens): Promise<void>;
  /**
   * Clears stored tokens. If `expected` is provided:
   * - as a string or null: clears only if the stored refresh token matches it.
   * - as an object: clears only if the specified refreshToken and/or accessToken match the stored tokens.
   * If omitted (undefined), clears unconditionally and returns true.
   * Returns true if cleared, false if the stored tokens did not match.
   */
  clearTokens(sub: string, expected?: string | null | ClearTokensExpected): Promise<boolean>;
  /**
   * Atomically replaces the stored tokens with `next` if the stored refresh token equals
   * `expectedRefreshToken`, and returns `next`. Otherwise another request already renewed them, so
   * the stored tokens are returned untouched. If nothing is stored (the user disconnected
   * meanwhile), returns null without writing.
   */
  swapTokens(sub: string, expectedRefreshToken: string, next: LinearTokens): Promise<LinearTokens | null>;
  /** The shared calendar, sorted by start date, then end date, then label. */
  listDaysOff(): Promise<DayOff[]>;
  /** Adds an entry to the shared calendar; `sub` is recorded as its author. */
  addDayOff(sub: string, input: DayOffInput, opts?: AddDayOffOptions): Promise<DayOff>;
  /** Removes an entry. Returns false if there was none with that id. */
  deleteDayOff(id: string): Promise<boolean>;
}
