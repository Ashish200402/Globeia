import Redis from "ioredis";

export const ORDERS_CACHE_PREFIX = "papertrail:orders:";
export const ORDERS_CACHE_TTL_SECONDS = 60;
export const STATUS_RATE_LIMIT = {
  limit: 20,
  windowSeconds: 60,
} as const;

export interface RedisClientLike {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, mode: "EX", seconds: number): Promise<unknown>;
  del(...keys: string[]): Promise<number>;
  incr(key: string): Promise<number>;
  expire(key: string, seconds: number): Promise<number>;
  ttl(key: string): Promise<number>;
  scan(
    cursor: string,
    matchToken: "MATCH",
    pattern: string,
    countToken: "COUNT",
    count: number
  ): Promise<[string, string[]]>;
}

const globalForRedis = globalThis as unknown as {
  papertrailRedis: Redis | null | undefined;
  papertrailRedisWarned: boolean | undefined;
  papertrailMemoryRateLimit: Map<string, { count: number; resetAt: number }> | undefined;
};

function warnOnce(message: string): void {
  if (!globalForRedis.papertrailRedisWarned) {
    globalForRedis.papertrailRedisWarned = true;
    console.warn(`[redis] ${message}`);
  }
}

/**
 * Returns the shared ioredis client when REDIS_URL is configured, or null otherwise.
 * Configured to fail fast so requests gracefully fall back to PostgreSQL when Redis is offline.
 */
export function getRedisClient(): Redis | null {
  const url = process.env.REDIS_URL?.trim();
  if (!url) {
    return null;
  }

  if (globalForRedis.papertrailRedis !== undefined) {
    return globalForRedis.papertrailRedis;
  }

  const client = new Redis(url, {
    lazyConnect: true,
    maxRetriesPerRequest: 1,
    enableOfflineQueue: false,
    connectTimeout: 4000,
    retryStrategy: (times) => (times > 2 ? null : Math.min(times * 200, 500)),
  });

  client.on("error", (err) => {
    warnOnce(`Unavailable (${err.message}). Falling back to PostgreSQL / in-memory store.`);
  });

  globalForRedis.papertrailRedis = client;
  return client;
}

async function ensureConnected(client: RedisClientLike): Promise<void> {
  if (
    "status" in client &&
    "connect" in client &&
    typeof client.connect === "function" &&
    client.status === "wait"
  ) {
    await (client as Redis).connect();
  }
}

export async function pingRedis(): Promise<"connected" | "disabled" | "unavailable"> {
  const client = getRedisClient();
  if (!client) {
    return "disabled";
  }
  try {
    await ensureConnected(client);
    const res = await client.ping();
    return res === "PONG" ? "connected" : "unavailable";
  } catch {
    return "unavailable";
  }
}

export function buildOrdersCacheKey(
  today: string,
  stage: string,
  risk: string
): string {
  return `${ORDERS_CACHE_PREFIX}list:${today}:${stage}:${risk}`;
}

export async function cacheGet<T>(
  key: string,
  client: RedisClientLike | null = getRedisClient()
): Promise<{ hit: true; value: T } | { hit: false; value: null }> {
  if (!client) {
    return { hit: false, value: null };
  }
  try {
    await ensureConnected(client);
    const raw = await client.get(key);
    if (raw === null) {
      return { hit: false, value: null };
    }
    return { hit: true, value: JSON.parse(raw) as T };
  } catch (err) {
    warnOnce(`Read failed (${err instanceof Error ? err.message : String(err)}).`);
    return { hit: false, value: null };
  }
}

export async function cacheSet(
  key: string,
  value: unknown,
  ttlSeconds: number = ORDERS_CACHE_TTL_SECONDS,
  client: RedisClientLike | null = getRedisClient()
): Promise<boolean> {
  if (!client) {
    return false;
  }
  try {
    await ensureConnected(client);
    await client.set(key, JSON.stringify(value), "EX", ttlSeconds);
    return true;
  } catch (err) {
    warnOnce(`Write failed (${err instanceof Error ? err.message : String(err)}).`);
    return false;
  }
}

/**
 * Deletes keys matching `pattern` using non-blocking SCAN (never KEYS *).
 */
export async function cacheDeleteByPattern(
  pattern: string,
  client: RedisClientLike | null = getRedisClient()
): Promise<number> {
  if (!client) {
    return 0;
  }
  try {
    await ensureConnected(client);
    let cursor = "0";
    let deleted = 0;
    do {
      const [nextCursor, keys] = await client.scan(
        cursor,
        "MATCH",
        pattern,
        "COUNT",
        100
      );
      if (keys.length > 0) {
        deleted += await client.del(...keys);
      }
      cursor = nextCursor;
    } while (cursor !== "0");
    return deleted;
  } catch (err) {
    warnOnce(`Invalidation failed (${err instanceof Error ? err.message : String(err)}).`);
    return 0;
  }
}

export async function invalidateOrdersCache(
  client: RedisClientLike | null = getRedisClient()
): Promise<number> {
  return cacheDeleteByPattern(`${ORDERS_CACHE_PREFIX}*`, client);
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  retryAfterSeconds: number;
  store: "redis" | "memory";
}

function checkMemoryRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
  nowMs: number = Date.now()
): RateLimitResult {
  if (!globalForRedis.papertrailMemoryRateLimit) {
    globalForRedis.papertrailMemoryRateLimit = new Map();
  }
  const store = globalForRedis.papertrailMemoryRateLimit;
  const existing = store.get(key);

  if (!existing || existing.resetAt <= nowMs) {
    store.set(key, { count: 1, resetAt: nowMs + windowSeconds * 1000 });
    return {
      allowed: true,
      limit,
      remaining: Math.max(0, limit - 1),
      retryAfterSeconds: windowSeconds,
      store: "memory",
    };
  }

  existing.count += 1;
  const retryAfterSeconds = Math.max(1, Math.ceil((existing.resetAt - nowMs) / 1000));
  return {
    allowed: existing.count <= limit,
    limit,
    remaining: Math.max(0, limit - existing.count),
    retryAfterSeconds,
    store: "memory",
  };
}

/**
 * Fixed-window rate limiter backed by Redis (atomic INCR + EXPIRE).
 * Falls back transparently to an in-memory Map when Redis is unset or unreachable.
 */
export async function checkRateLimit(
  key: string,
  limit: number = STATUS_RATE_LIMIT.limit,
  windowSeconds: number = STATUS_RATE_LIMIT.windowSeconds,
  client: RedisClientLike | null = getRedisClient()
): Promise<RateLimitResult> {
  if (!client) {
    return checkMemoryRateLimit(key, limit, windowSeconds);
  }

  try {
    await ensureConnected(client);
    const count = await client.incr(key);
    if (count === 1) {
      await client.expire(key, windowSeconds);
    }
    const rawTtl = await client.ttl(key);
    const retryAfterSeconds = rawTtl > 0 ? rawTtl : windowSeconds;
    return {
      allowed: count <= limit,
      limit,
      remaining: Math.max(0, limit - count),
      retryAfterSeconds,
      store: "redis",
    };
  } catch (err) {
    warnOnce(`Rate limit fallback (${err instanceof Error ? err.message : String(err)}).`);
    return checkMemoryRateLimit(key, limit, windowSeconds);
  }
}

export function resetMemoryRateLimitForTests(): void {
  globalForRedis.papertrailMemoryRateLimit?.clear();
}
