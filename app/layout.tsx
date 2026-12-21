import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// Fraunces (the headline font) is loaded with a plain Google Fonts stylesheet instead of
// next/font/google: the Turbopack build rejects it with "queries have exactly one entry".
// globals.css still reads --font-fraunces, which is defined on <html> below.
const FRAUNCES_CSS = "https://fonts.googleapis.com/css2?family=Fraunces:wght@500;600&display=swap";

export const metadata: Metadata = {
  title: "Veloceia — AI Front Desk for Barbers & Stylists",
  description:
    "Veloceia is an AI assistant for barbers and hair stylists: record client cuts and color formulas by voice, answer booking questions with an AI chat on your booking page, and sync appointments with Google Calendar.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
      style={{ "--font-fraunces": "'Fraunces', Georgia, 'Times New Roman', serif" } as React.CSSProperties}
    >
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link rel="stylesheet" href={FRAUNCES_CSS} />
        {/* Add this line inside <head> */}
        <link rel="manifest" href="/manifest.json" />
      </head>
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
