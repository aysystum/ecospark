"use client";

import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, useTransition } from "react";
import { Check, ImageUp, Library, Loader2, X } from "lucide-react";
import { proposeTaskAction, uploadImageAction } from "@/app/(app)/tasks/actions";
import { Button } from "@/components/ui/Button";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { cn } from "@/lib/cn";
import { resolveMedia } from "@/lib/media";

/**
 * The task proposal composer (§1.6). Title, description, category,
 * difficulty, verification mode and one hero image from either the member's
 * own upload or the curated library. Points flow from difficulty — the
 * author never sets money. The proposal lands in the staff console and
 * nothing is assignable until a moderator clears it.
 */

const CATEGORIES = ["energy", "water", "waste", "transport", "food", "nature", "community", "learning"] as const;
const POINTS: Record<number, number> = { 1: 10, 2: 30, 3: 60, 4: 120, 5: 250 };

/** The curated library (§1.5b): free-license artwork, keyed by category. */
export const STOCK_LIBRARY: Record<string, { label: string; path: string }[]> = {
  energy: [{ label: "Solar rooftop", path: "library/energy-solar.jpg" }, { label: "Wind array", path: "library/energy-wind.jpg" }, { label: "Home meter", path: "library/energy-meter.jpg" }],
  water: [{ label: "Rain barrel", path: "library/water-barrel.jpg" }, { label: "Tap & leak", path: "library/water-tap.jpg" }, { label: "River bank", path: "library/water-river.jpg" }],
  waste: [{ label: "Sorting bins", path: "library/waste-bins.jpg" }, { label: "Compost heap", path: "library/waste-compost.jpg" }, { label: "Repair bench", path: "library/waste-repair.jpg" }],
  transport: [{ label: "City cycling", path: "library/transport-bike.jpg" }, { label: "Bus stop", path: "library/transport-bus.jpg" }, { label: "EV charging", path: "library/transport-ev.jpg" }],
  food: [{ label: "Market veg", path: "library/food-market.jpg" }, { label: "Meal prep", path: "library/food-meal.jpg" }, { label: "Garden bed", path: "library/food-garden.jpg" }],
  nature: [{ label: "Tree planting", path: "library/nature-tree.jpg" }, { label: "Wildflower strip", path: "library/nature-flowers.jpg" }, { label: "Park cleanup", path: "library/nature-park.jpg" }],
  community: [{ label: "Neighbours", path: "library/community-neighbours.jpg" }, { label: "Swap shelf", path: "library/community-shelf.jpg" }, { label: "Workshop", path: "library/community-workshop.jpg" }],
  learning: [{ label: "Reading nook", path: "library/learning-reading.jpg" }, { label: "Classroom", path: "library/learning-class.jpg" }, { label: "Notes & plan", path: "library/learning-notes.jpg" }],
};

async function downscale(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1920 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise((res) => canvas.toBlob((b) => res(b ?? file), "image/jpeg", 0.86));
  } catch {
    return file;
  }
}

export function ProposeSheet({ demo, onClose }: { demo: boolean; onClose: () => void }) {
  const reduce = useReducedMotion();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<(typeof CATEGORIES)[number]>("nature");
  const [difficulty, setDifficulty] = useState(2);
  const [proof, setProof] = useState<"photo" | "receipt" | "checkbox" | "timer">("photo");
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [browserOpen, setBrowserOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !pending && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pending]);
  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const ready = title.trim().length >= 8 && description.trim().length >= 20;

  async function pick(f: File | undefined) {
    if (!f) return;
    setUploadError(null);
    setUploading(true);
    setPreview(URL.createObjectURL(f));
    try {
      const fd = new FormData();
      fd.set("kind", "task-art");
      fd.set("file", await downscale(f), "art.jpg");
      const r = await uploadImageAction(fd);
      if (!r.ok) {
        setUploadError(r.error);
        setImageUrl(null);
        setPreview(null);
      } else {
        setImageUrl(r.path);
      }
    } finally {
      setUploading(false);
    }
  }

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await proposeTaskAction({ title: title.trim(), description: description.trim(), category, difficulty, imageUrl, proof });
      if (!r.ok) return setError(r.error);
      setSent(true);
      window.setTimeout(onClose, 1800);
    });

  return (
    <motion.div
      className="fixed inset-0 z-[60] flex items-end justify-center bg-ink-0/70 backdrop-blur-md sm:items-center sm:p-4"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && !pending && onClose()}
    >
      <motion.div
        role="dialog"
        aria-modal="true"
        aria-labelledby="propose-title"
        initial={reduce ? false : { y: 60, opacity: 0, scale: 0.98 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={reduce ? undefined : { y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="relative max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-t-[28px] border border-line-strong bg-ink-1 shadow-[var(--shadow-float)] sm:rounded-[28px]"
      >
        <div aria-hidden className="absolute inset-x-0 top-0 h-1 bg-accent shadow-[0_0_24px_var(--accent-glow)]" />
        <header className="flex items-start gap-3 p-5 pb-0">
          <div className="min-w-0 flex-1">
            <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em] text-accent">Custom task</p>
            <h2 id="propose-title" className="mt-1 font-display text-xl font-semibold leading-tight">
              Propose a task for everyone
            </h2>
            <p className="mt-1.5 text-sm text-text-2">If it passes review it joins the shared pool — growers everywhere can take it on. Spark follows the difficulty you set.</p>
          </div>
          <button onClick={onClose} disabled={pending} className="grid size-9 shrink-0 place-items-center rounded-xl text-text-3 hover:bg-white/[0.06] hover:text-text-1" aria-label="Close">
            <X className="size-4" />
          </button>
        </header>

        <div className="space-y-4 p-5">
          {sent ? (
            <div className="py-10 text-center">
              <span className="mx-auto grid size-14 place-items-center rounded-full bg-accent text-accent-ink">
                <Check className="size-7" strokeWidth={3} aria-hidden />
              </span>
              <p className="mt-4 font-display text-xl font-semibold">Proposal received</p>
              <p className="mx-auto mt-1.5 max-w-sm text-sm text-text-2">A moderator usually answers within a day. You&apos;ll get a notification either way.</p>
            </div>
          ) : (
            <>
              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Title</span>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value.slice(0, 120))}
                  placeholder="e.g. Run the recycling for my whole building"
                  className="mt-1.5 w-full rounded-xl border border-line-strong bg-ink-2 px-4 py-3 text-sm outline-none placeholder:text-text-3 focus:border-accent/50"
                />
              </label>

              <label className="block">
                <span className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">What exactly should someone do — and photograph?</span>
                <textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value.slice(0, 600))}
                  rows={3}
                  placeholder="Be concrete: what counts as done, and what should the proof photo show?"
                  className="mt-1.5 w-full resize-none rounded-xl border border-line-strong bg-ink-2 px-4 py-3 text-sm leading-relaxed outline-none placeholder:text-text-3 focus:border-accent/50"
                />
                <span className="tabular mt-1 block text-right text-[0.625rem] text-text-3">{description.length}/600</span>
              </label>

              <fieldset>
                <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Category</legend>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {CATEGORIES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setCategory(c)}
                      className={cn("rounded-full border px-3 py-1.5 text-xs font-semibold capitalize transition-colors", category === c ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-2 hover:border-line-strong")}
                    >
                      {c}
                    </button>
                  ))}
                </div>
              </fieldset>

              <div className="grid grid-cols-2 gap-4">
                <fieldset>
                  <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Difficulty</legend>
                  <div className="mt-2 flex gap-1.5" role="radiogroup" aria-label="Difficulty">
                    {[1, 2, 3, 4, 5].map((d) => (
                      <button
                        key={d}
                        type="button"
                        role="radio"
                        aria-checked={difficulty === d}
                        onClick={() => setDifficulty(d)}
                        className={cn("size-8 rounded-lg border text-xs font-bold transition-colors", difficulty === d ? "border-accent/60 bg-accent/10 text-accent" : "border-line text-text-3 hover:border-line-strong")}
                      >
                        {d}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 flex items-center gap-1 text-sm font-semibold text-spark tabular">
                    +{POINTS[difficulty]} <SparkIcon className="size-3.5" /> on completion
                  </p>
                </fieldset>
                <fieldset>
                  <legend className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Verification</legend>
                  <select
                    value={proof}
                    onChange={(e) => setProof(e.target.value as typeof proof)}
                    className="mt-2 w-full rounded-xl border border-line-strong bg-ink-2 px-3 py-2.5 text-sm outline-none focus:border-accent/50"
                  >
                    <option value="photo">Photo proof</option>
                    <option value="receipt">Receipt proof</option>
                    <option value="checkbox">Self-declared + photo</option>
                    <option value="timer">Timed activity</option>
                  </select>
                </fieldset>
              </div>

              {/* Hero image: upload or curated pick, previewed live (§1.5) */}
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold uppercase tracking-[0.14em] text-text-3">Hero image (optional)</span>
                  <button type="button" onClick={() => setBrowserOpen((v) => !v)} className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:brightness-110">
                    <Library className="size-3.5" aria-hidden /> {browserOpen ? "Hide library" : "Pick from library"}
                  </button>
                </div>
                <AnimatePresence>
                  {browserOpen && (
                    <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
                      <div className="mt-2 grid grid-cols-3 gap-2">
                        {(STOCK_LIBRARY[category] ?? []).map((s) => (
                          <button
                            key={s.path}
                            type="button"
                            onClick={() => {
                              setImageUrl(s.path);
                              setPreview(null);
                              setBrowserOpen(false);
                            }}
                            className={cn(
                              "group relative aspect-[4/3] overflow-hidden rounded-xl border",
                              imageUrl === s.path ? "border-accent ring-1 ring-accent" : "border-line hover:border-line-strong",
                            )}
                          >
                            <span className="grid size-full place-items-center bg-ink-2 text-[0.625rem] text-text-3 group-hover:text-text-2">{s.label}</span>
                          </button>
                        ))}
                        <p className="col-span-3 text-[0.625rem] text-text-3">Library artwork ships with the app; your upload replaces it.</p>
                      </div>
                    </motion.div>
                  )}
                </AnimatePresence>
                <input ref={fileRef} type="file" accept="image/*" className="sr-only" onChange={(e) => void pick(e.target.files?.[0])} aria-label="Task hero image" />
                <div className="mt-2">
                  {uploading ? (
                    <div className="flex h-28 items-center justify-center rounded-xl border border-dashed border-line-strong text-text-3">
                      <Loader2 className="size-5 animate-spin" aria-hidden />
                    </div>
                  ) : imageUrl && !preview ? (
                    <div className="relative h-28 overflow-hidden rounded-xl border border-line">
                      <Image src={resolveMedia(imageUrl) ?? ""} alt="" fill unoptimized className="object-cover" />
                      <button type="button" onClick={() => setImageUrl(null)} className="absolute right-2 top-2 rounded-lg bg-ink-0/80 px-2 py-1 text-xs">Remove</button>
                    </div>
                  ) : preview ? (
                    <div className="relative h-28 overflow-hidden rounded-xl border border-line">
                      <Image src={preview} alt="" fill unoptimized className="object-cover" />
                      <button type="button" onClick={() => { setImageUrl(null); setPreview(null); }} className="absolute right-2 top-2 rounded-lg bg-ink-0/80 px-2 py-1 text-xs">Remove</button>
                    </div>
                  ) : (
                    <button type="button" onClick={() => fileRef.current?.click()} className="flex h-28 w-full flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-line-strong text-text-3 transition-colors hover:border-accent/50 hover:text-text-2">
                      <ImageUp className="size-6" aria-hidden />
                      <span className="text-xs">Upload your own photo</span>
                    </button>
                  )}
                </div>
                {uploadError && <p className="mt-2 text-xs text-danger">{uploadError}</p>}
              </div>

              {error && <p role="alert" className="rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{error}</p>}

              <div className="flex items-center justify-between gap-3 border-t border-line pt-4">
                <p className="text-xs text-text-3">{demo ? "Demo session — proposals queue locally." : "A moderator reviews every proposal."}</p>
                {confirming ? (
                  <span className="flex items-center gap-2">
                    <Button variant="spark" onClick={submit} disabled={!ready || pending}>
                      {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null} Send for review
                    </Button>
                    <Button variant="ghost" onClick={() => setConfirming(false)}>Edit</Button>
                  </span>
                ) : (
                  <Button variant="spark" onClick={() => setConfirming(true)} disabled={!ready}>
                    Submit proposal
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
