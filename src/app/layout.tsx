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

export const metadata: Metadata = {
  title: "VoiceVault",
  description: "녹음 전사 · 템플릿 AI 분석 · 지식저장소",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="ko"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/* globals.css의 레이어 밖 `body{}` 규칙(= `--background`/`--foreground`)이 유틸리티
          레이어를 이기므로, 여기 클래스는 그 값과 반드시 일치해야 한다 — 어긋나면 클래스가
          조용히 죽는다(이전 body의 하드코딩 회색 배경 클래스가 정확히 그랬다 — 라이트에서도
          한 번도 적용된 적이 없었다). 두 곳 모두 surface/fg를 가리키게 맞춰 둔다. */}
      <body className="min-h-full flex flex-col bg-surface text-fg">{children}</body>
    </html>
  );
}
