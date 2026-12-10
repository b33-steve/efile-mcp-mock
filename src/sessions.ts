/**
 * Per-session sandbox state for the hosted server.
 *
 * Each MCP session id gets its own MockMef (its own submissions), so two people using the public sandbox at
 * the same time never see each other's submissions or trigger each other's duplicate check.
 *
 * Memory stays bounded three ways:
 *  - a session that has been idle for `idleMs` (default 30 minutes) is dropped;
 *  - at most `maxSessions` sessions are kept; when full, the least recently used one is dropped;
 *  - each session keeps at most `maxSubmissions` submissions; the oldest is dropped first.
 *
 * There are no timers. Idle sessions are swept whenever the store is used, which suits a serverless function.
 * State lives in the memory of one server instance, so a session can also be lost when the instance restarts.
 */
import { randomUUID } from "node:crypto";
import { MockMef } from "./mockMef.js";

export const DEFAULT_IDLE_MS = 30 * 60_000;
export const DEFAULT_MAX_SESSIONS = 200;
export const DEFAULT_MAX_SUBMISSIONS = 100;

export interface SessionStoreOptions {
  idleMs?: number;
  maxSessions?: number;
  maxSubmissions?: number;
  /** Clock in milliseconds. Tests pass a fake one. */
  now?: () => number;
}

interface Entry {
  mef: MockMef;
  lastSeen: number;
}

export class SessionStore {
  /** Kept in least-recently-used-first order: a used session is moved to the end. */
  private readonly sessions = new Map<string, Entry>();
  private readonly idleMs: number;
  private readonly maxSessions: number;
  private readonly maxSubmissions: number;
  private readonly now: () => number;

  constructor(opts: SessionStoreOptions = {}) {
    this.idleMs = opts.idleMs ?? DEFAULT_IDLE_MS;
    this.maxSessions = opts.maxSessions ?? DEFAULT_MAX_SESSIONS;
    this.maxSubmissions = opts.maxSubmissions ?? DEFAULT_MAX_SUBMISSIONS;
    this.now = opts.now ?? Date.now;
  }

  get size(): number {
    this.sweep();
    return this.sessions.size;
  }

  has(id: string): boolean {
    this.sweep();
    return this.sessions.has(id);
  }

  /** Start a new session with a fresh random id. */
  create(): { id: string; mef: MockMef } {
    const id = randomUUID();
    return { id, mef: this.open(id) };
  }

  /**
   * The store for a session id. An id the server does not know (new, expired or from another server instance)
   * starts a new empty session under that id. Using a session resets its idle clock.
   */
  get(id: string): MockMef {
    this.sweep();
    const entry = this.sessions.get(id);
    if (!entry) return this.open(id);
    entry.lastSeen = this.now();
    this.sessions.delete(id);
    this.sessions.set(id, entry);
    return entry.mef;
  }

  delete(id: string): boolean {
    return this.sessions.delete(id);
  }

  private open(id: string): MockMef {
    this.sweep();
    while (this.sessions.size >= this.maxSessions) {
      const oldest = this.sessions.keys().next().value;
      if (oldest === undefined) break;
      this.sessions.delete(oldest);
    }
    const mef = new MockMef({ maxRecords: this.maxSubmissions });
    this.sessions.set(id, { mef, lastSeen: this.now() });
    return mef;
  }

  /** Drop sessions idle past the timeout. The map is ordered by last use, so stop at the first live one. */
  private sweep(): void {
    const cutoff = this.now() - this.idleMs;
    for (const [id, entry] of this.sessions) {
      if (entry.lastSeen > cutoff) break;
      this.sessions.delete(id);
    }
  }
}
