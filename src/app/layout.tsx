import type { Metadata } from "next";
import Link from "next/link";
import { getToday } from "@/lib/config";
import { formatShortDateWithDay } from "@/lib/working-days";
import "./globals.css";

export const metadata: Metadata = {
  title: "PaperTrail — Order Tracking",
  description: "Globeia PaperTrail operations queue and customer order status tracker.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const today = getToday();
  const formattedToday = formatShortDateWithDay(today);

  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <div className="topbar-inner">
            <Link href="/" className="brand">
              <span className="brand-mark" aria-hidden="true">
                PT
              </span>
              <span>PaperTrail</span>
            </Link>

            <div className="nav-right">
              <span className="today-pill" title="Configured via APP_TODAY in src/lib/config.ts">
                Today: <strong>{formattedToday}, {today.slice(0, 4)}</strong>
              </span>
              <nav className="nav-links" aria-label="Primary navigation">
                <Link href="/" className="nav-link">
                  Operations
                </Link>
                <Link href="/status" className="nav-link">
                  Customer Status
                </Link>
              </nav>
            </div>
          </div>
        </header>
        <main>{children}</main>
      </body>
    </html>
  );
}
