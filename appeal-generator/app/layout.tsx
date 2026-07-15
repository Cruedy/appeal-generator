import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "TELCOR Appeal Assistant",
  description: "Compare clinical documentation with medical policy criteria and draft a focused insurance appeal.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
