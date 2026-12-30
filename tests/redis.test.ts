import { execSync } from "node:child_process";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { seedOrders } from "../prisma/seed";
import { listOrdersData, transitionOrder } from "@/lib/orders-service";
import {
  buildOrdersCacheKey,
  cacheDeleteByPattern,
  cacheGet,
  cacheSet,
  checkRateLimit,
  resetMemoryRateLimitForTests,
  type RedisClientLike,
} from "@/lib/redis";

class FakeRedis implements RedisClientLike {
  public readonly data = new Map<string, string>();
  public readonly expiries = new Map<string, number>();

  async get(key: string): Promise<string | null> {
    return this.data.get(key) ?? null;
  }

  async set(key: string, value: string, _mode: "EX", seconds: number): Promise<string> {
    this.data.set(key, value);
    this.expiries.set(key, seconds);
    return "OK";
  }

  async del(...keys: string[]): Promise<number> {
    let removed = 0;
    for (const k of keys) {
      if (this.data.delete(k)) {
        this.expiries.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  async incr(key: string): Promise<number> {
    const next = Number(this.data.get(key) ?? "0") + 1;
    this.data.set(key, String(next));
    return next;
  }

  async expire(key: string, seconds: number): Promise<number> {
    if (!this.data.has(key)) return 0;
    this.expiries.set(key, seconds);
    return 1;
  }

  async ttl(key: string): Promise<number> {
    return this.expiries.get(key) ?? -1;
  }

  async scan(
    _cursor: string,
    _matchToken: "MATCH",
    pattern: string
  ): Promise<[string, string[]]> {
    const regex = new RegExp(`^${pattern.replace(/\*/g, ".*")}$`);
    const matches = [...this.data.keys()].filter((k) => regex.test(k));
    return ["0", matches];
  }
}

function createFailingRedis(): RedisClientLike {
  const fail = async () => {
    throw new Error("ECONNREFUSED");
  };
  return {
    get: fail,
    set: fail,
    del: fail,
    incr: fail,
    expire: fail,
    ttl: fail,
    scan: fail,
  };
}

const TEST_SCHEMA = "test_redis";

function withSchema(baseUrl: string, schema: string): string {
  const url = new URL(baseUrl);
  url.searchParams.set("schema", schema);
  return url.toString();
}

const BASE_DB_URL = process.env.TEST_DATABASE_URL ?? process.env.DATABASE_URL ?? "";
let prisma: PrismaClient;

beforeAll(async () => {
  if (!BASE_DB_URL.startsWith("postgres")) {
    throw new Error(
      'PostgreSQL DATABASE_URL is required in .env (e.g. "postgresql://postgres:PASSWORD@localhost:5432/papertrail?schema=public").'
    );
  }

  const testDbUrl = withSchema(BASE_DB_URL, TEST_SCHEMA);
  prisma = new PrismaClient({
    datasources: { db: { url: testDbUrl } },
  });

  await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${TEST_SCHEMA}" CASCADE`);
  await prisma.$executeRawUnsafe(`CREATE SCHEMA "${TEST_SCHEMA}"`);

  execSync("npx prisma db push --skip-generate --accept-data-loss", {
    env: { ...process.env, DATABASE_URL: testDbUrl },
    stdio: "pipe",
  });

  await seedOrders(prisma);
});

afterAll(async () => {
  if (prisma) {
    await prisma.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${TEST_SCHEMA}" CASCADE`);
    await prisma.$disconnect();
  }
});

beforeEach(() => {
  resetMemoryRateLimitForTests();
});

describe("Redis cache & invalidation", () => {
  it("stores, hits, and invalidates order cache entries via SCAN", async () => {
    const fake = new FakeRedis();
    const key = buildOrdersCacheKey("2027-01-11", "ALL", "ALL");

    expect(await cacheGet(key, fake)).toEqual({ hit: false, value: null });
    expect(await cacheSet(key, { hello: "world" }, 60, fake)).toBe(true);
    expect(await cacheGet<{ hello: string }>(key, fake)).toEqual({
      hit: true,
      value: { hello: "world" },
    });
    expect(fake.expiries.get(key)).toBe(60);

    const deleted = await cacheDeleteByPattern("papertrail:orders:*", fake);
    expect(deleted).toBe(1);
    expect(await cacheGet(key, fake)).toEqual({ hit: false, value: null });
  });

  it("caches listOrdersData (MISS -> HIT) and invalidates after valid transition", async () => {
    const fake = new FakeRedis();

    const first = await listOrdersData({
      db: prisma,
      redis: fake,
      today: "2027-01-11",
    });
    expect(first.cacheStatus).toBe("MISS");
    expect(first.summary.total).toBe(12);

    const second = await listOrdersData({
      db: prisma,
      redis: fake,
      today: "2027-01-11",
    });
    expect(second.cacheStatus).toBe("HIT");
    expect(second.summary.total).toBe(12);

    // Invalid transition does NOT wipe cache
    await expect(
      transitionOrder(
        "PT-1011",
        { action: "ADVANCE", toStage: "DELIVERED", actorName: "Tester" },
        { db: prisma, redis: fake, today: "2027-01-11" }
      )
    ).rejects.toMatchObject({ status: 409 });
    expect(fake.data.size).toBe(1);

    // Valid transition invalidates cache immediately after commit
    await transitionOrder(
      "PT-1011",
      { action: "ADVANCE", actorName: "Samira" },
      { db: prisma, redis: fake, today: "2027-01-11" }
    );
    expect(fake.data.size).toBe(0);

    const after = await listOrdersData({
      db: prisma,
      redis: fake,
      today: "2027-01-11",
    });
    expect(after.cacheStatus).toBe("MISS");
    expect(after.orders.find((o) => o.reference === "PT-1011")!.stage).toBe(
      "DOCS_CHECKED"
    );
  });

  it("gracefully falls back to PostgreSQL when Redis throws errors", async () => {
    const failing = createFailingRedis();
    const res = await listOrdersData({
      db: prisma,
      redis: failing,
      today: "2027-01-11",
    });
    expect(res.cacheStatus).toBe("BYPASS");
    expect(res.orders).toHaveLength(12);
  });
});

describe("rate limiter (Redis & in-memory fallback)", () => {
  it("enforces fixed-window limit in Redis", async () => {
    const fake = new FakeRedis();
    const r1 = await checkRateLimit("rl:test", 2, 60, fake);
    const r2 = await checkRateLimit("rl:test", 2, 60, fake);
    const r3 = await checkRateLimit("rl:test", 2, 60, fake);

    expect(r1).toMatchObject({ allowed: true, remaining: 1, store: "redis" });
    expect(r2).toMatchObject({ allowed: true, remaining: 0, store: "redis" });
    expect(r3).toMatchObject({ allowed: false, remaining: 0, store: "redis" });
    expect(r3.retryAfterSeconds).toBeGreaterThan(0);
  });

  it("falls back to in-memory rate limit when Redis is null or fails", async () => {
    const r1 = await checkRateLimit("rl:mem", 2, 60, null);
    const r2 = await checkRateLimit("rl:mem", 2, 60, createFailingRedis());
    const r3 = await checkRateLimit("rl:mem", 2, 60, null);

    expect(r1).toMatchObject({ allowed: true, remaining: 1, store: "memory" });
    expect(r2).toMatchObject({ allowed: true, remaining: 0, store: "memory" });
    expect(r3).toMatchObject({ allowed: false, remaining: 0, store: "memory" });
  });
});
