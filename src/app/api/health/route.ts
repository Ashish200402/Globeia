import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { pingRedis } from "@/lib/redis";

export const dynamic = "force-dynamic";

export async function GET() {
  let database: "connected" | "error" = "connected";
  try {
    await prisma.$queryRaw`SELECT 1`;
  } catch {
    database = "error";
  }

  const redis = await pingRedis();

  return NextResponse.json(
    {
      status: database === "connected" ? "ok" : "degraded",
      databaseEngine: "postgresql",
      database,
      redis,
    },
    { status: database === "connected" ? 200 : 503 }
  );
}
