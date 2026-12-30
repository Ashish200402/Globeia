import { PrismaClient } from "@prisma/client";
import fs from "node:fs";
import path from "node:path";
import { normalizeEmail, normalizeReference } from "../src/lib/orders-domain";
import { isOrderStage, isServiceType } from "../src/lib/types";

interface RawOrder {
  reference: string;
  customerName: string;
  email: string;
  service: string;
  receivedOn: string;
  stage: string;
  stageSince: string;
  neededBy: string | null;
  heldFrom: string | null;
  holdReason: string | null;
}

export { normalizeEmail, normalizeReference };

export async function seedOrders(prisma: PrismaClient): Promise<{
  created: number;
  skipped: number;
  total: number;
}> {
  const dataPath = path.resolve(process.cwd(), "prisma", "data", "orders.json");
  const rawContent = fs.readFileSync(dataPath, "utf-8");
  const rawOrders = JSON.parse(rawContent) as RawOrder[];

  let created = 0;
  let skipped = 0;

  for (const raw of rawOrders) {
    const reference = normalizeReference(raw.reference);
    const email = normalizeEmail(raw.email);
    const customerName = raw.customerName.trim();

    if (!isServiceType(raw.service)) {
      throw new Error(`Invalid service "${raw.service}" for order ${reference}`);
    }
    if (!isOrderStage(raw.stage)) {
      throw new Error(`Invalid stage "${raw.stage}" for order ${reference}`);
    }
    if (raw.heldFrom !== null && !isOrderStage(raw.heldFrom)) {
      throw new Error(`Invalid heldFrom "${raw.heldFrom}" for order ${reference}`);
    }

    const existing = await prisma.order.findUnique({ where: { reference } });
    if (existing) {
      skipped += 1;
      continue;
    }

    // Preserve holdReason as-is (e.g., PT-1009 has null in source data)
    const holdReason = raw.holdReason !== null ? raw.holdReason.trim() || null : null;

    await prisma.$transaction(async (tx) => {
      const order = await tx.order.create({
        data: {
          reference,
          customerName,
          email,
          service: raw.service,
          receivedOn: raw.receivedOn,
          stage: raw.stage,
          stageSince: raw.stageSince,
          neededBy: raw.neededBy,
          heldFrom: raw.heldFrom,
          holdReason,
        },
      });

      const noteParts: string[] = ["Imported from initial orders.json"];
      if (raw.email !== email) {
        noteParts.push("email normalized");
      }
      if (raw.stage === "ON_HOLD" && holdReason === null) {
        noteParts.push("hold reason missing in source data");
      }

      await tx.orderHistory.create({
        data: {
          orderId: order.id,
          action: "SEEDED",
          fromStage: null,
          toStage: raw.stage,
          reason: holdReason ?? noteParts.join("; "),
          actorName: "System Seed",
        },
      });
    });

    created += 1;
  }

  return { created, skipped, total: rawOrders.length };
}

async function main() {
  const prisma = new PrismaClient();
  try {
    const result = await seedOrders(prisma);
    console.log(
      `Seed complete: ${result.created} created, ${result.skipped} skipped (${result.total} total in orders.json).`
    );
  } finally {
    await prisma.$disconnect();
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectRun) {
  main().catch((err) => {
    console.error("Seed failed:", err);
    process.exit(1);
  });
}
