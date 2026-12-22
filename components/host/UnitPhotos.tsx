"use client";

import Image from "next/image";
import { useState } from "react";
import { MAX_PHOTOS } from "@/lib/listing";
import type { Unit } from "@/lib/types";

const LONG_SIDE = 1920;

/** A photo at most 1920 px long, as JPEG. Redrawing it also drops hidden data such as where it was taken. */
async function shrink(file: File): Promise<Blob> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, LONG_SIDE / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return new Promise((resolve, reject) => canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("unreadable"))), "image/jpeg", 0.86));
}

/** Uploads photos one after the other (they are kept in this order); returns what went wrong, if anything. */
export async function uploadPhotos(unitId: string, files: File[]): Promise<string | null> {
  for (const file of files) {
    let photo: Blob;
    try {
      photo = await shrink(file);
    } catch {
      return `${file.name} can't be read as a photo. Try a JPEG or PNG.`;
    }
    const form = new FormData();
    form.set("unitId", unitId);
    form.set("photo", new File([photo], "photo.jpg", { type: "image/jpeg" }));
    const res = await fetch("/api/host/photos", { method: "POST", body: form });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      return body?.error ?? `Upload failed (${res.status})`;
    }
  }
  return null;
}

/** The photos of a unit, with buttons to add and remove them, and one to take the listing down. */
export function UnitPhotos({ unit, onChanged }: { unit: Unit; onChanged: () => Promise<void> }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function run(label: string, work: () => Promise<string | null>) {
    setBusy(label);
    setError(await work());
    await onChanged();
    setBusy(null);
  }
  const send = async (url: string, body: Record<string, string>): Promise<string | null> => {
    const res = await fetch(url, { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (res.ok) return null;
    return ((await res.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${res.status})`;
  };

  return (
    <div className="mt-4 border-t border-neutral-100 pt-4">
      <p className="mb-2 text-sm font-semibold">Photos ({unit.photos.length})</p>
      <ul className="flex flex-wrap gap-2">
        {unit.photos.map((src, i) => (
          <li key={`${i}-${src.slice(-40)}`} className="relative h-20 w-28 overflow-hidden rounded-xl bg-neutral-100">
            <Image src={src} alt={`Photo ${i + 1}`} fill sizes="112px" unoptimized className="object-cover" />
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => void run("Removing…", () => send("/api/host/photos", { unitId: unit.id, url: src }))}
              aria-label={`Remove photo ${i + 1}`}
              className="absolute top-1 right-1 rounded-full bg-black/60 px-1.5 text-xs leading-5 text-white hover:bg-black"
            >
              ✕
            </button>
          </li>
        ))}
        {unit.photos.length < MAX_PHOTOS && (
          <li>
            <label className="grid h-20 w-28 cursor-pointer place-items-center rounded-xl border border-dashed border-neutral-300 text-center text-sm text-neutral-600 hover:border-neutral-500">
              {busy ?? "+ Add photos"}
              <input
                type="file"
                multiple
                accept="image/*"
                disabled={busy !== null}
                className="sr-only"
                onChange={(e) => {
                  const files = [...(e.target.files ?? [])];
                  e.target.value = "";
                  if (files.length > 0) void run("Uploading…", () => uploadPhotos(unit.id, files));
                }}
              />
            </label>
          </li>
        )}
      </ul>
      {error && <p role="alert" className="mt-2 text-sm text-rose-600">{error}</p>}
      <button
        type="button"
        disabled={busy !== null}
        onClick={() => {
          if (window.confirm(`Remove “${unit.title}” from the site? This can't be undone.`)) void run("Removing…", () => send("/api/host/units", { unitId: unit.id }));
        }}
        className="mt-3 text-sm font-medium text-rose-700 hover:underline disabled:opacity-40"
      >
        Remove this listing
      </button>
    </div>
  );
}
