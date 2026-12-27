"use client";

import { useEffect } from "react";

/**
 * Opens the browser's print dialog once the report has drawn (app/reports/car?print=quick|full): "Save as PDF" there
 * is the download. Nothing is generated or sent anywhere.
 */
export function PrintOnOpen({ mode }: { mode: "quick" | "full" }) {
  useEffect(() => {
    const root = document.documentElement;
    root.classList.add(`print-${mode}`);
    const t = window.setTimeout(() => window.print(), 300);
    return () => {
      window.clearTimeout(t);
      root.classList.remove(`print-${mode}`);
    };
  }, [mode]);
  return null;
}
