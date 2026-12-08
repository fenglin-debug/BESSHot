// In-memory batched delta aggregator for anonymous daily growth metrics.
// Avoids per-request hot-row database locks while keeping memory strictly bounded.
import { beijingDate } from "@aihot/contracts/time";
import type { ContentGroup, GrowthCategory, GrowthMetricRow } from "../shared.ts";

export interface GrowthRecordInput {
  category: GrowthCategory;
  channel: string;
  contentGroup: ContentGroup;
  action: string;
}

export interface GrowthAggregatorOptions {
  writer: (rows: readonly GrowthMetricRow[]) => Promise<void>;
  /** Periodic flush interval in milliseconds (default 10s). */
  flushIntervalMs?: number;
  /** Immediate flush safety cap on distinct keys in the active buffer (default 2,000). */
  maxKeys?: number;
  /** Hard upper bound on retained keys during transient DB failures (default 4,000). */
  maxPendingKeys?: number;
  /** Injectable clock for deterministic testing. */
  now?: () => Date;
  onError?: (error: unknown) => void;
}

const DEFAULT_FLUSH_INTERVAL_MS = 10_000;
const DEFAULT_MAX_KEYS = 2_000;
const DEFAULT_MAX_PENDING_KEYS = 4_000;

function encodeKey(day: string, input: GrowthRecordInput): string {
  return `${day}\t${input.category}\t${input.channel}\t${input.contentGroup}\t${input.action}`;
}

function decodeKey(key: string, count: number): GrowthMetricRow {
  const [day, category, channel, contentGroup, action] = key.split("\t");
  return {
    day: day!,
    category: category as GrowthCategory,
    channel: channel!,
    contentGroup: contentGroup as ContentGroup,
    action: action!,
    count,
  };
}

export class GrowthAggregator {
  private buffer = new Map<string, number>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private inflight: Promise<void> | null = null;
  private readonly writer: (rows: readonly GrowthMetricRow[]) => Promise<void>;
  private readonly flushIntervalMs: number;
  private readonly maxKeys: number;
  private readonly maxPendingKeys: number;
  private readonly now: () => Date;
  private readonly onError: (error: unknown) => void;

  constructor(options: GrowthAggregatorOptions) {
    this.writer = options.writer;
    this.flushIntervalMs = options.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS;
    this.maxKeys = Math.max(1, options.maxKeys ?? DEFAULT_MAX_KEYS);
    this.maxPendingKeys = Math.max(this.maxKeys, options.maxPendingKeys ?? DEFAULT_MAX_PENDING_KEYS);
    this.now = options.now ?? (() => new Date());
    this.onError = options.onError ?? ((error) => {
      console.error(JSON.stringify({ level: "error", msg: "growth analytics flush failed", err: String(error) }));
    });
  }

  get pendingKeys(): number {
    return this.buffer.size;
  }

  /** Records one anonymous metric increment in O(1); triggers an async flush once `maxKeys` is reached. */
  record(input: GrowthRecordInput, delta = 1, at?: Date): void {
    if (!Number.isFinite(delta) || delta <= 0) return;
    const day = beijingDate(at ?? this.now());
    const key = encodeKey(day, input);
    const existing = this.buffer.get(key);
    if (existing !== undefined) {
      this.buffer.set(key, existing + delta);
    } else if (this.buffer.size < this.maxPendingKeys) {
      this.buffer.set(key, delta);
    }
    if (this.buffer.size >= this.maxKeys && !this.inflight) {
      void this.flush();
    }
  }

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => {
      void this.flush();
    }, this.flushIntervalMs);
    this.timer.unref?.();
  }

  /** Stops the periodic timer and drains all buffered counts to storage. */
  async stop(): Promise<void> {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    await this.flush();
  }

  /** Flushes currently buffered counts; concurrent callers wait and drain any newly arrived deltas. */
  async flush(): Promise<void> {
    if (this.inflight) {
      await this.inflight;
      if (this.buffer.size === 0) return;
    }
    const run = this.drainOnce();
    this.inflight = run;
    try {
      await run;
    } finally {
      if (this.inflight === run) this.inflight = null;
    }
  }

  private async drainOnce(): Promise<void> {
    if (this.buffer.size === 0) return;
    const batch = this.buffer;
    this.buffer = new Map();
    const rows: GrowthMetricRow[] = [];
    for (const [key, count] of batch) {
      if (count > 0) rows.push(decodeKey(key, count));
    }
    if (rows.length === 0) return;
    // Deterministic ordering avoids PostgreSQL row-lock deadlocks across concurrent writers.
    rows.sort((a, b) =>
      a.day.localeCompare(b.day)
      || a.category.localeCompare(b.category)
      || a.channel.localeCompare(b.channel)
      || a.contentGroup.localeCompare(b.contentGroup)
      || a.action.localeCompare(b.action));
    try {
      await this.writer(rows);
    } catch (error) {
      this.onError(error);
      // Re-merge failed deltas up to the hard memory cap so brief DB hiccups do not drop data or OOM.
      for (const [key, count] of batch) {
        const current = this.buffer.get(key);
        if (current !== undefined) {
          this.buffer.set(key, current + count);
        } else if (this.buffer.size < this.maxPendingKeys) {
          this.buffer.set(key, count);
        }
      }
    }
  }
}
