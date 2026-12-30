import Link from "next/link";

export default function NotFound() {
  return (
    <div className="container-narrow" style={{ textAlign: "center" }}>
      <h1 className="page-title">Order not found</h1>
      <p className="page-subtitle" style={{ marginBottom: "1.25rem" }}>
        The order or page you requested could not be found.
      </p>
      <Link href="/" className="btn btn-primary">
        Back to Operations Queue
      </Link>
    </div>
  );
}
