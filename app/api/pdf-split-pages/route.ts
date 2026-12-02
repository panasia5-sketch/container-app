import { NextRequest, NextResponse } from "next/server";
import { splitPdfIntoPagesZip } from "@/lib/pdf-split-pages";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 300;

const MAX_BYTES = 40 * 1024 * 1024; // 40 MB

export async function POST(request: NextRequest) {
  try {
    const formData = await request.formData();
    const file = formData.get("file");

    if (!(file instanceof File)) {
      return NextResponse.json(
        { error: "PDF 파일이 필요합니다. (file 필드)" },
        { status: 400 },
      );
    }

    if (file.size <= 0) {
      return NextResponse.json({ error: "빈 파일입니다." }, { status: 400 });
    }

    if (file.size > MAX_BYTES) {
      return NextResponse.json(
        { error: "파일이 너무 큽니다. 최대 40MB까지 지원합니다." },
        { status: 413 },
      );
    }

    const typeOk =
      file.type === "application/pdf" ||
      file.name.toLowerCase().endsWith(".pdf");
    if (!typeOk) {
      return NextResponse.json(
        { error: "PDF 파일만 업로드할 수 있습니다." },
        { status: 400 },
      );
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const result = await splitPdfIntoPagesZip(
      new Uint8Array(buffer),
      file.name || "document.pdf",
    );

    const summary = {
      pageCount: result.pageCount,
      fileCount: result.files.length,
      files: result.files,
    };

    const zipBuffer = Buffer.from(result.zipBytes);
    const headers = new Headers();
    headers.set("Content-Type", "application/zip");
    headers.set(
      "Content-Disposition",
      `attachment; filename="${encodeURIComponent(result.zipFilename)}"`,
    );
    headers.set(
      "X-Pdf-Split-Summary",
      encodeURIComponent(JSON.stringify(summary)),
    );
    headers.set(
      "Access-Control-Expose-Headers",
      "X-Pdf-Split-Summary, Content-Disposition",
    );

    return new NextResponse(zipBuffer, { status: 200, headers });
  } catch (err) {
    console.error("pdf-split-pages failed:", err);
    const message =
      err instanceof Error
        ? err.message
        : "PDF 페이지 분할 중 오류가 발생했습니다.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
