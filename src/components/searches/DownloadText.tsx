"use client";

/** Saves text already on the page as a file. Made on this device: nothing is asked of the server and nothing is sent. */
export function DownloadText({ text, file, label }: { text: string; file: string; label: string }) {
  function download() {
    const href = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = href;
    a.download = file;
    a.click();
    URL.revokeObjectURL(href);
  }
  return <button type="button" onClick={download} className="btn btn-secondary">{label}</button>;
}
