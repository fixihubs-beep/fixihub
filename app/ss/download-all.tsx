"use client";
import { useState } from "react";
import { zipSync } from "fflate";

/** Builds the ZIP in the browser from the images already on the site (nothing stored twice). */
export function DownloadAll({ files }: { files: string[] }) {
  const [done, setDone] = useState<number | null>(null), [error, setError] = useState("");
  async function run() {
    setError(""); setDone(0);
    try {
      const entries: Record<string, [Uint8Array, { level: 0 }]> = {};
      let n = 0;
      for (let i = 0; i < files.length; i += 6) {
        await Promise.all(files.slice(i, i + 6).map(async f => {
          const r = await fetch(`/ss/${f}`);
          if (!r.ok) throw Error(`Could not load ${f}`);
          const folder = f.endsWith("-mobile.jpg") ? "mobile" : "desktop";
          entries[`fixihub-screenshots/${folder}/${f}`] = [new Uint8Array(await r.arrayBuffer()), { level: 0 }];
          setDone(++n);
        }));
      }
      const zip = zipSync(entries);
      const url = URL.createObjectURL(new Blob([zip as BlobPart], { type: "application/zip" }));
      const a = document.createElement("a"); a.href = url; a.download = "fixihub-screenshots.zip"; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
    } catch (e) { setError((e as Error).message); } finally { setDone(null); }
  }
  return <div className="ss-download">
    <button className="button primary" disabled={done !== null} onClick={() => void run()}>
      {done === null ? `⬇ Download all (${files.length} images, ZIP)` : `Preparing… ${done}/${files.length}`}
    </button>
    {error && <p className="form-error">{error}</p>}
  </div>;
}
