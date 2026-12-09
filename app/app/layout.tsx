import type { Metadata } from "next";
import { DemoFrame } from "@/components/demo-frame";
import "./globals.css";

export const metadata: Metadata = {
  title: "ColdChain Lend",
  description: "감천항 냉동수산물 재고 RWA 토큰 담보 대출 데모",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ko">
      <body className="min-h-full antialiased">
        <DemoFrame>{children}</DemoFrame>
      </body>
    </html>
  );
}
