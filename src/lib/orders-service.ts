import type { PrismaClient } from "@prisma/client";
import { getToday } from "@/lib/config";
import { toCustomerOrderView } from "@/lib/customer-view";
import { prisma as defaultPrisma } from "@/lib/db";
import { ConflictError, NotFoundError, ServiceError } from "@/lib/errors";
import {
  enrichOrders,
  filterOrders,
  normalizeEmail,
  normalizeReference,
  summarizeOrders,
} from "@/lib/orders-domain";
import { defaultPriorityScorer, type PriorityScorer } from "@/lib/priority";
import {
  invalidateOrdersCache,
  buildOrdersCacheKey,
  cacheGet,
  cacheSet,
  ORDERS_CACHE_TTL_SECONDS,
  type RedisClientLike,
} from "@/lib/redis";
import {
  defaultOrderStateMachine,
  type OrderStateMachine,
  type TransitionInput,
} from "@/lib/transitions";
import type {
  CustomerOrderView,
  HistoryAction,
  OrderDetailView,
  OrderStage,
  OrderSummaryCounts,
  OrderView,
  PriorityOrderItem,
  RiskFilter,
} from "@/lib/types";

export { ServiceError };

export interface ListOrdersResult {
  today: string;
  summary: OrderSummaryCounts;
  orders: OrderView[];
  topPriority: PriorityOrderItem[];
  cacheStatus?: "HIT" | "MISS" | "BYPASS";
}

export interface OrderServiceDeps {
  db: PrismaClient;
  redis?: RedisClientLike | null;
  stateMachine?: OrderStateMachine;
  priorityScorer?: PriorityScorer;
  todayProvider?: () => string;
  useCache?: boolean;
}

/**
 * Application service orchestrating persistence (Prisma/PostgreSQL),
 * domain rules (OrderStateMachine, PriorityScorer), and cache invalidation (Redis).
 * Dependencies are injected so every path is unit- and integration-testable.
 */
export class OrderService {
  private readonly db: PrismaClient;
  private readonly redis: RedisClientLike | null | undefined;
  private readonly stateMachine: OrderStateMachine;
  private readonly priorityScorer: PriorityScorer;
  private readonly todayProvider: () => string;
  private readonly defaultUseCache: boolean;

  constructor(deps: OrderServiceDeps) {
    this.db = deps.db;
    this.redis = deps.redis;
    this.stateMachine = deps.stateMachine ?? defaultOrderStateMachine;
    this.priorityScorer = deps.priorityScorer ?? defaultPriorityScorer;
    this.todayProvider = deps.todayProvider ?? getToday;
    this.defaultUseCache = deps.useCache ?? true;
  }

  public async listOrders(
    options: { stage?: string; risk?: RiskFilter; today?: string; useCache?: boolean } = {}
  ): Promise<ListOrdersResult> {
    const today = options.today ?? this.todayProvider();
    const stageFilter = options.stage?.trim().toUpperCase() || "ALL";
    const riskFilter: RiskFilter = options.risk ?? "ALL";
    const shouldUseCache = options.useCache ?? this.defaultUseCache;
    const cacheKey = buildOrdersCacheKey(today, stageFilter, riskFilter);

    if (shouldUseCache) {
      const cached = await cacheGet<Omit<ListOrdersResult, "cacheStatus">>(
        cacheKey,
        this.redis
      );
      if (cached.hit) {
        return { ...cached.value, cacheStatus: "HIT" };
      }
    }

    const records = await this.db.order.findMany({
      orderBy: [{ reference: "asc" }],
    });

    const enrichedAll = enrichOrders(records, today);
    const payload = {
      today,
      summary: summarizeOrders(enrichedAll),
      orders: filterOrders(enrichedAll, stageFilter, riskFilter),
      topPriority: this.priorityScorer.rankTop(enrichedAll),
    };

    let cacheStatus: "HIT" | "MISS" | "BYPASS" = "BYPASS";
    if (shouldUseCache) {
      const stored = await cacheSet(
        cacheKey,
        payload,
        ORDERS_CACHE_TTL_SECONDS,
        this.redis
      );
      cacheStatus = stored ? "MISS" : "BYPASS";
    }

    return { ...payload, cacheStatus };
  }

  public async getDetail(
    rawReference: string,
    options: { today?: string } = {}
  ): Promise<OrderDetailView | null> {
    const today = options.today ?? this.todayProvider();
    const reference = normalizeReference(rawReference);

    const allRecords = await this.db.order.findMany({
      orderBy: [{ reference: "asc" }],
    });
    const target = allRecords.find((o) => o.reference === reference);
    if (!target) {
      return null;
    }

    const enrichedAll = enrichOrders(allRecords, today);
    const enriched = enrichedAll.find((o) => o.reference === reference);
    if (!enriched) {
      return null;
    }

    const historyRecords = await this.db.orderHistory.findMany({
      where: { orderId: target.id },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });

    return {
      ...enriched,
      history: historyRecords.map((h) => ({
        id: h.id,
        action: h.action as HistoryAction,
        fromStage: h.fromStage as OrderStage | null,
        toStage: h.toStage as OrderStage,
        reason: h.reason,
        actorName: h.actorName,
        createdAt: h.createdAt.toISOString(),
      })),
    };
  }

  /**
   * Executes a state-changing transition strictly inside a Prisma $transaction.
   * Uses an optimistic stage check on UPDATE to prevent concurrent race conditions,
   * and invalidates cached order lists only after the transaction commits.
   */
  public async transition(
    rawReference: string,
    input: TransitionInput,
    options: { today?: string; invalidateCache?: boolean } = {}
  ): Promise<OrderDetailView> {
    const today = options.today ?? this.todayProvider();
    const reference = normalizeReference(rawReference);

    await this.db.$transaction(async (tx) => {
      const existing = await tx.order.findUnique({ where: { reference } });
      if (!existing) {
        throw new NotFoundError(`Order "${reference}" not found.`);
      }

      const validation = this.stateMachine.validate(
        {
          stage: existing.stage as OrderStage,
          heldFrom: existing.heldFrom as OrderStage | null,
        },
        input
      );

      if (!validation.ok) {
        throw new ServiceError(validation.status, validation.error);
      }

      const { plan } = validation;
      const updateResult = await tx.order.updateMany({
        where: { id: existing.id, stage: existing.stage },
        data: {
          stage: plan.toStage,
          stageSince: today,
          heldFrom: plan.heldFrom,
          holdReason: plan.holdReason,
        },
      });

      if (updateResult.count === 0) {
        throw new ConflictError(
          "Order stage was modified concurrently by another request. Please refresh and try again."
        );
      }

      await tx.orderHistory.create({
        data: {
          orderId: existing.id,
          action: plan.action,
          fromStage: plan.fromStage,
          toStage: plan.toStage,
          reason: plan.historyReason,
          actorName: plan.actorName,
        },
      });
    });

    if (options.invalidateCache ?? this.defaultUseCache) {
      await invalidateOrdersCache(this.redis);
    }

    const updated = await this.getDetail(reference, { today });
    if (!updated) {
      throw new NotFoundError(`Order "${reference}" not found after update.`);
    }
    return updated;
  }

  /**
   * Safe customer lookup by reference + email (trimmed & case-insensitive).
   * Returns null on any mismatch to prevent order enumeration.
   */
  public async lookupCustomer(
    rawReference: string,
    rawEmail: string,
    options: { today?: string } = {}
  ): Promise<CustomerOrderView | null> {
    const today = options.today ?? this.todayProvider();
    const reference = normalizeReference(rawReference);
    const email = normalizeEmail(rawEmail);

    if (!reference || !email) {
      return null;
    }

    const record = await this.db.order.findUnique({ where: { reference } });
    if (!record || normalizeEmail(record.email) !== email) {
      return null;
    }

    // Enrich in isolation so duplicate sibling references are never computed or leaked.
    const [enriched] = enrichOrders([record], today);
    return enriched ? toCustomerOrderView(enriched) : null;
  }
}

const defaultOrderService = new OrderService({ db: defaultPrisma });

function resolveService(options: {
  db?: PrismaClient;
  redis?: RedisClientLike | null;
  useCache?: boolean;
}): OrderService {
  if (!options.db && options.redis === undefined && options.useCache === undefined) {
    return defaultOrderService;
  }
  const useCache =
    options.useCache ?? (options.db === undefined || options.redis !== undefined);
  return new OrderService({
    db: options.db ?? defaultPrisma,
    redis: options.redis,
    useCache,
  });
}

export function listOrdersData(
  options: {
    stage?: string;
    risk?: RiskFilter;
    today?: string;
    db?: PrismaClient;
    redis?: RedisClientLike | null;
    useCache?: boolean;
  } = {}
): Promise<ListOrdersResult> {
  return resolveService(options).listOrders({
    stage: options.stage,
    risk: options.risk,
    today: options.today,
  });
}

export function getOrderDetail(
  rawReference: string,
  options: { today?: string; db?: PrismaClient } = {}
): Promise<OrderDetailView | null> {
  return resolveService({ db: options.db, useCache: false }).getDetail(
    rawReference,
    { today: options.today }
  );
}

export function transitionOrder(
  rawReference: string,
  input: TransitionInput,
  options: { today?: string; db?: PrismaClient; redis?: RedisClientLike | null } = {}
): Promise<OrderDetailView> {
  return resolveService(options).transition(rawReference, input, {
    today: options.today,
  });
}

export function lookupCustomerOrder(
  rawReference: string,
  rawEmail: string,
  options: { today?: string; db?: PrismaClient } = {}
): Promise<CustomerOrderView | null> {
  return resolveService({ db: options.db, useCache: false }).lookupCustomer(
    rawReference,
    rawEmail,
    { today: options.today }
  );
}
