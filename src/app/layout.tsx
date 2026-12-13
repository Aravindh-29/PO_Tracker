import type { Metadata } from "next";
import { connection } from "next/server";
import "./globals.css";

export const metadata: Metadata = {
  title: "PO Tracker · INFOCUS",
  description: "INFOCUS purchase order and resource billing workspace.",
  icons: { icon: "/brand/infocus-wordmark.png" },
};
export default async function Layout({ children }: { children: React.ReactNode }) {
  await connection();
  return (
    <html lang="en-SG">
      <body>{children}</body>
    </html>
  );
}
