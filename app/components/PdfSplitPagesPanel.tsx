"use client";

import { useRef, useState } from "react";
import { useLanguage } from "@/lib/i18n/LanguageProvider";

type SplitSummary = {
  pageCount: number;
  fileCount: number;
  files: Array<{ filename: string; page: number }>;
};

export default function PdfSplitPagesPanel() {
  const { t } = useLanguage();
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<SplitSummary | null>(null);
  const [downloadUrl, setDownloadUrl] = useState<string | null>(null);
  const [downloadName, setDownloadName] = useState("document-pages.zip");

  const resetResult = () => {
    setError(null);
    setSummary(null);
    if (downloadUrl) {
      URL.revokeObjectURL(downloadUrl);
      setDownloadUrl(null);
    }
  };

  const onFileChange = (next: File | null) => {
    resetResult();
    setFile(next);
  };

  const handleProcess = async () => {
    if (!file) {
      setError(t("pdf.noFile"));
      return;
    }

    resetResult();
    setProcessing(true);

    try {
      const body = new FormData();
      body.append("file", file);

      const res = await fetch("/api/pdf-split-pages", {
        method: "POST",
        body,
      });

      if (!res.ok) {
        let message = t("pdf.splitFailed");
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) message = data.error;
        } catch {
          /* ignore */
        }
        setError(message);
        return;
      }

      const header = res.headers.get("X-Pdf-Split-Summary");
      if (header) {
        try {
          setSummary(JSON.parse(decodeURIComponent(header)) as SplitSummary);
        } catch {
          /* ignore malformed summary */
        }
      }

      const disposition = res.headers.get("Content-Disposition");
      const match = disposition?.match(/filename="?([^"]+)"?/i);
      if (match?.[1]) {
        setDownloadName(decodeURIComponent(match[1]));
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      setDownloadUrl(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : t("pdf.splitFailed"));
    } finally {
      setProcessing(false);
    }
  };

  return (
    <section className="space-y-6">
      <div className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-stone-900">
          {t("pdf.splitTitle")}
        </h2>
        <p className="mt-1 text-sm text-stone-500">{t("pdf.splitHint")}</p>

        <div className="mt-6 space-y-4">
          <div>
            <label
              htmlFor="pdf-split-file"
              className="mb-1.5 block text-sm font-medium text-stone-700"
            >
              {t("pdf.fileLabel")}
            </label>
            <input
              id="pdf-split-file"
              ref={inputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="block w-full text-sm text-stone-600 file:mr-4 file:rounded-lg file:border-0 file:bg-teal-50 file:px-4 file:py-2 file:text-sm file:font-medium file:text-teal-800 hover:file:bg-teal-100"
              onChange={(e) => onFileChange(e.target.files?.[0] ?? null)}
            />
            {file && (
              <p className="mt-1.5 text-xs text-stone-500">
                {file.name} ({(file.size / 1024).toFixed(1)} KB)
              </p>
            )}
          </div>

          {error && (
            <p className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {error}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => void handleProcess()}
              disabled={processing || !file}
              className="rounded-lg bg-teal-700 px-4 py-2.5 text-sm font-medium text-white hover:bg-teal-800 disabled:cursor-not-allowed disabled:opacity-60"
            >
              {processing ? t("pdf.splitProcessing") : t("pdf.splitProcess")}
            </button>
            {downloadUrl && (
              <a
                href={downloadUrl}
                download={downloadName}
                className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-sm font-medium text-teal-900 hover:bg-teal-100"
              >
                {t("pdf.downloadZip")}
              </a>
            )}
          </div>
        </div>
      </div>

      {summary && (
        <div className="rounded-xl border border-stone-200 bg-white p-6 shadow-sm">
          <h3 className="text-base font-semibold text-stone-900">
            {t("pdf.splitResultTitle")}
          </h3>
          <p className="mt-1 text-sm text-stone-500">
            {t("pdf.splitResultSummary", {
              pages: String(summary.pageCount),
              files: String(summary.fileCount),
            })}
          </p>
          <p className="mt-2 text-xs text-stone-400">
            {t("pdf.splitNamingHint")}
          </p>
          {summary.files.length > 0 && (
            <ul className="mt-4 max-h-56 overflow-auto rounded-lg border border-stone-100 bg-stone-50 px-3 py-2 text-xs text-stone-600">
              {summary.files.slice(0, 40).map((f) => (
                <li key={f.filename} className="py-0.5 font-mono">
                  {f.filename}
                </li>
              ))}
              {summary.files.length > 40 && (
                <li className="py-0.5 text-stone-400">
                  … +{summary.files.length - 40}
                </li>
              )}
            </ul>
          )}
        </div>
      )}
    </section>
  );
}
