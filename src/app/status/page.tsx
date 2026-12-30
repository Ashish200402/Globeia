import { StatusLookup } from "@/components/StatusLookup";

export const dynamic = "force-dynamic";

export default function CustomerStatusPage() {
  return (
    <div className="container-narrow">
      <div className="page-header" style={{ textAlign: "center" }}>
        <h1 className="page-title">Check Your Order Status</h1>
        <p className="page-subtitle">
          Enter your order reference and the email address used on your order to see your latest progress.
        </p>
      </div>

      <StatusLookup />

      <p className="footer-note" style={{ textAlign: "center" }}>
        Looking up by email is case-insensitive. For your privacy, we only show order status when both your reference and email match.
      </p>
    </div>
  );
}
