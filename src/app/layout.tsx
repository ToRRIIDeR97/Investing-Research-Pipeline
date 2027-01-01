import type { Metadata } from "next";
import { preload } from "react-dom";
import "./globals.css";
import inter from "./fonts/inter-latin.woff2";
import display from "./fonts/plus-jakarta-sans-latin.woff2";
import { AppShell } from "@/components/app-shell";

export const metadata: Metadata = {
  title: { default: "Pragma Research", template: "%s · Pragma Research" },
  description: "Evidence-backed investment research with a plan you approve",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  for (const font of [inter, display]) preload(font, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">
        <AppShell>{children}</AppShell>
      </body>
    </html>
  );
}
