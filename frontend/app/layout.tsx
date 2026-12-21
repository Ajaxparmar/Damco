import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Morning Brief",
  description: "Read your WhatsApp messages and ask about your day.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="font-sans">
      <body>{children}</body>
    </html>
  );
}
