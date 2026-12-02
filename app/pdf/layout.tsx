import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "PDF 도구",
  description:
    "고객 코드 분류와 페이지별 분할로 PDF를 나눠 ZIP으로 내려받습니다.",
};

export default function PdfLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return children;
}
