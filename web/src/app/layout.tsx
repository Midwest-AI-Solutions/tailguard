import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
});

export const metadata: Metadata = {
  title: "TailGuard — Oracle-vs-Long-Tail AI Risk Sentinel on Solana",
  description:
    "Real-time Solana DeFi risk sentinel combining Chainlink Data Feeds, CoinGecko long-tail DEX pool intelligence, AI root-cause investigation, and an Anchor on-chain circuit breaker.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body
        className={`${inter.variable} ${jetbrainsMono.variable} min-h-screen bg-[#07090D] text-slate-100 antialiased selection:bg-emerald-500/20 selection:text-emerald-200`}
      >
        {children}
      </body>
    </html>
  );
}
