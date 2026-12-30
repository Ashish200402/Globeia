import { OpsDashboard } from "@/components/OpsDashboard";
import { listOrdersData } from "@/lib/orders-service";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const data = await listOrdersData();

  return (
    <div className="container">
      <OpsDashboard
        today={data.today}
        initialOrders={data.orders}
        summary={data.summary}
        topPriority={data.topPriority}
      />
    </div>
  );
}
