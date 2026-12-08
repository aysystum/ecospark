"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, ImagePlus, Loader2, Trash2, Upload } from "lucide-react";
import { saveProfileMediaAction } from "@/app/(app)/settings/actions";
import { getBrowserSupabase } from "@/lib/supabase/client";
import { Button } from "@/components/ui/Button";
import { cn } from "@/lib/cn";
import type { AccountSettingsData } from "@/lib/settings/types";
import { Card } from "./controls";
import { useToast } from "./Toaster";

/**
 * Photo and banner uploads. The browser downscales to WebP and writes the
 * object under the user's own storage folder; only then does the server
 * action record the URL (the RPC re-checks the folder). Nothing large ever
 * reaches the database, and a rejected type or oversized file is caught
 * before the network.
 */

type Slot = "avatar" | "banner";

const MAX_SOURCE_BYTES = 12 * 1024 * 1024;
const TARGET: Record<Slot, { w: number; h: number; bucket: string }> = {
  avatar: { w: 512, h: 512, bucket: "avatars" },
  banner: { w: 1600, h: 520, bucket: "banners" },
};

export function ProfileMedia({ account }: { account: AccountSettingsData["account"] }) {
  const toast = useToast();
  const router = useRouter();
  const [avatar, setAvatar] = useState<string | null>(account.avatarUrl);
  const [banner, setBanner] = useState<string | null>(account.bannerUrl);
  const [busy, setBusy] = useState<Slot | null>(null);
  const avatarInput = useRef<HTMLInputElement>(null);
  const bannerInput = useRef<HTMLInputElement>(null);
  const inputFor = (slot: Slot) => (slot === "avatar" ? avatarInput.current : bannerInput.current);

  async function upload(slot: Slot, file: File) {
    const supabase = getBrowserSupabase();
    if (!supabase) {
      toast({ tone: "error", message: "Uploads need a live account — this demo session keeps them local only." });
      return;
    }
    if (!file.type.startsWith("image/")) {
      toast({ tone: "error", message: "That file isn't an image. Use a JPEG, PNG or WebP." });
      return;
    }
    if (file.size > MAX_SOURCE_BYTES) {
      toast({ tone: "error", message: "That picture is over 12 MB. Pick a smaller one." });
      return;
    }

    setBusy(slot);
    try {
      const { w, h, bucket } = TARGET[slot];
      const blob = await toWebp(file, w, h);
      const path = `${account.id}/${slot}-${Date.now()}.webp`;
      const { error } = await supabase.storage.from(bucket).upload(path, blob, {
        contentType: "image/webp",
        cacheControl: "31536000",
        upsert: false,
      });
      if (error) throw new Error(error.message);

      const url = supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
      const next = slot === "avatar" ? { avatarUrl: url, bannerUrl: banner } : { avatarUrl: avatar, bannerUrl: url };
      const res = await saveProfileMediaAction(next);
      if (!res.ok) {
        void supabase.storage.from(bucket).remove([path]);
        toast({ tone: "error", message: res.error });
        return;
      }
      if (slot === "avatar") setAvatar(res.data.avatarUrl);
      else setBanner(res.data.bannerUrl);
      void removeOld(supabase, slot === "avatar" ? avatar : banner);
      toast({ message: slot === "avatar" ? "Profile photo updated." : "Profile banner updated." });
      router.refresh();
    } catch (e) {
      toast({ tone: "error", message: e instanceof Error ? e.message : "The upload failed. Try again." });
    } finally {
      setBusy(null);
      const el = inputFor(slot);
      if (el) el.value = "";
    }
  }

  async function clear(slot: Slot) {
    setBusy(slot);
    try {
      const next = slot === "avatar" ? { avatarUrl: null, bannerUrl: banner } : { avatarUrl: avatar, bannerUrl: null };
      const res = await saveProfileMediaAction(next);
      if (!res.ok) {
        toast({ tone: "error", message: res.error });
        return;
      }
      if (slot === "avatar") setAvatar(null);
      else setBanner(null);
      const supabase = getBrowserSupabase();
      if (supabase) void removeOld(supabase, slot === "avatar" ? avatar : banner);
      toast({ message: slot === "avatar" ? "Back to your initial." : "Back to the generated banner." });
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  return (
    <Card title="Photo & banner" description="Real pictures, downscaled in your browser before they upload. WebP, up to 12 MB in.">
      <div className="space-y-5">
        <div
          className="relative overflow-hidden rounded-2xl border border-line"
          style={{
            aspectRatio: "1600 / 520",
            background: banner
              ? undefined
              : "radial-gradient(120% 180% at 85% -20%, rgba(70,240,160,0.28), transparent 55%), linear-gradient(160deg, var(--ink-3), var(--ink-1))",
          }}
        >
          {banner && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={banner} alt="Your profile banner" className="size-full object-cover" />
          )}
          <div className="absolute inset-0 bg-gradient-to-t from-ink-0/70 via-transparent to-transparent" />
          <div className="absolute bottom-3 right-3 flex gap-2">
            <input
              ref={bannerInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload("banner", f);
              }}
            />
            <Button type="button" size="sm" variant="secondary" onClick={() => bannerInput.current?.click()} loading={busy === "banner"}>
              {busy === "banner" ? null : <ImagePlus className="size-3.5" aria-hidden />} {banner ? "Replace banner" : "Upload banner"}
            </Button>
            {banner && (
              <Button type="button" size="sm" variant="ghost" onClick={() => void clear("banner")} disabled={busy === "banner"} aria-label="Remove banner">
                <Trash2 className="size-3.5" aria-hidden />
              </Button>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="relative shrink-0">
            <span className="grid size-20 place-items-center overflow-hidden rounded-full border-2 border-line-strong bg-ink-2">
              {avatar ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={avatar} alt="Your profile photo" className="size-full object-cover" />
              ) : (
                <span className="font-display text-xl font-bold text-accent">{account.username.slice(0, 2).toUpperCase()}</span>
              )}
            </span>
            <input
              ref={avatarInput}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="sr-only"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void upload("avatar", f);
              }}
            />
            <button
              type="button"
              onClick={() => avatarInput.current?.click()}
              aria-label="Upload profile photo"
              className={cn(
                "absolute -bottom-1 -right-1 grid size-7 place-items-center rounded-full border border-line-strong bg-ink-1 text-text-1 shadow transition-colors hover:border-accent/50 hover:text-accent",
                busy === "avatar" && "opacity-60",
              )}
            >
              {busy === "avatar" ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Camera className="size-3.5" aria-hidden />}
            </button>
          </div>

          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-text-1">Square photo, cropped to the centre</p>
            <p className="mt-0.5 text-xs leading-relaxed text-text-3">
              Shows on your profile, the boards, the feed and your messages. The banner sits across the top of your profile at 1600×520.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => avatarInput.current?.click()} loading={busy === "avatar"}>
                {busy === "avatar" ? null : <Upload className="size-3.5" aria-hidden />} {avatar ? "Replace photo" : "Upload photo"}
              </Button>
              {avatar && (
                <Button type="button" size="sm" variant="ghost" onClick={() => void clear("avatar")} disabled={busy === "avatar"}>
                  Remove
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

/** Centre-cropped WebP at the slot's canonical size. */
async function toWebp(file: File, w: number, h: number): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser can't prepare images for upload.");
  const scale = Math.max(w / bitmap.width, h / bitmap.height);
  const dw = bitmap.width * scale;
  const dh = bitmap.height * scale;
  ctx.drawImage(bitmap, (w - dw) / 2, (h - dh) / 2, dw, dh);
  bitmap.close();
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("We couldn't read that picture. Try another one."))), "image/webp", 0.9),
  );
}

/** Best-effort cleanup of the object a slot used to point at. */
async function removeOld(supabase: NonNullable<ReturnType<typeof getBrowserSupabase>>, url: string | null) {
  if (!url) return;
  const marker = "/object/public/";
  const i = url.indexOf(marker);
  if (i === -1) return;
  const [bucket, ...rest] = url.slice(i + marker.length).split("/");
  const path = decodeURIComponent(rest.join("/"));
  if (bucket && path) await supabase.storage.from(bucket).remove([path]).catch(() => undefined);
}
