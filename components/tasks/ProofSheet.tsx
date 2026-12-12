"use client";

import Image from "next/image";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState, useTransition } from "react";
import { Camera, Check, ImageUp, Leaf, RotateCcw, ScanLine, Timer, X } from "lucide-react";
import { startTimerAction, submitProofAction, type ProofVerdict } from "@/app/(app)/tasks/actions";
import { Button } from "@/components/ui/Button";
import { ProgressRing } from "@/components/ui/ProgressRing";
import { SparkIcon } from "@/components/ui/SparkIcon";
import { formatCo2 } from "@/lib/economy/format";
import type { TodayTask } from "@/lib/data/types";
import { cn } from "@/lib/cn";

// Demo-mode quiz (the live app renders the task's own questions; the answer
// key never leaves the database).
const DEMO_QUIZ = [
  { q: "What keeps the grid stable when wind output drops suddenly?", options: ["Batteries and fast-ramping reserves", "Turning off all solar panels", "Raising electricity prices to zero"] },
  { q: "Which hour usually has the cleanest power on a sunny grid?", options: ["Midnight", "Midday", "6 pm"] },
  { q: "What does 'demand response' mean?", options: ["Building more coal plants", "Shifting use to when supply is plentiful", "Exporting all power"] },
];
const DEMO_KEY = [0, 1, 1];

/** Downscale to ≤2048px and re-encode — fast mobile uploads, metadata gone before it leaves the device. */
async function downscale(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2048 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")!.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    return await new Promise((res) => canvas.toBlob((b) => res(b ?? file), "image/jpeg", 0.88));
  } catch {
    return file;
  }
}

export function ProofSheet({
  task,
  demo,
  onClose,
  onResolved,
}: {
  task: TodayTask;
  demo: boolean;
  onClose: () => void;
  onResolved: (v: ProofVerdict) => void;
}) {
  const reduce = useReducedMotion();
  const [verdict, setVerdict] = useState<ProofVerdict | null>(null);
  const [pending, start] = useTransition();
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const quiz = task.quiz?.length ? task.quiz : DEMO_QUIZ;
  const [answers, setAnswers] = useState<(number | null)[]>(() => quiz.map(() => null));
  const [timerStart, setTimerStart] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const fileRef = useRef<HTMLInputElement>(null);
  const required = demo ? 8 : 20 * 60; // seconds; the demo fast-forwards the 20-minute walk
  const color = `var(--cat-${task.category})`;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !pending && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose, pending]);

  useEffect(() => {
    if (timerStart === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 500);
    return () => window.clearInterval(id);
  }, [timerStart]);

  useEffect(() => () => void (preview && URL.revokeObjectURL(preview)), [preview]);

  const elapsed = timerStart ? Math.floor((now - timerStart) / 1000) : 0;
  // Photo proofs are mandatory on every completion (§1.1): self-declared
  // tasks ask for a declaration AND the evidence, timer/quiz attach what
  // they have. Only `none` proofs (instant achievements) skip the camera.
  const photoOptional = task.proof === "timer" || task.proof === "quiz";
  const wantsPhoto =
    task.proof === "photo" || task.proof === "receipt" || (task.proof === "checkbox" && !demo) || photoOptional;
  const ready =
    task.proof === "photo" || task.proof === "receipt"
      ? !!photo
      : task.proof === "checkbox" || task.proof === "none"
        ? confirmed && (!!photo || demo)
        : task.proof === "quiz"
          ? answers.every((a) => a !== null)
          : task.proof === "timer"
            ? elapsed >= required
            : false;

  function pick(f: File | undefined) {
    if (!f) return;
    setPhoto(f);
    setPreview(URL.createObjectURL(f));
  }

  function submit() {
    start(async () => {
      const fd = new FormData();
      fd.set("taskId", task.id);
      fd.set("kind", task.proof === "checkbox" && !demo ? "photo" : task.proof);
      fd.set("spark", String(task.spark));
      if (photo) fd.set("photo", await downscale(photo), "proof.jpg");
      if (task.proof === "quiz") {
        fd.set("answers", answers.map((a) => a ?? -1).join(","));
        if (demo) fd.set("score", String(answers.filter((a, i) => a === DEMO_KEY[i]).length));
      }
      const v = await submitProofAction(fd);
      setVerdict(v);
      if (v.outcome !== "error") onResolved(v);
    });
  }

  async function beginTimer() {
    const r = await startTimerAction(task.id);
    if (r.ok) setTimerStart(Date.now());
  }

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
        aria-labelledby="proof-title"
        initial={reduce ? false : { y: 60, opacity: 0, scale: 0.98 }}
        animate={{ y: 0, opacity: 1, scale: 1 }}
        exit={reduce ? undefined : { y: 40, opacity: 0 }}
        transition={{ type: "spring", stiffness: 300, damping: 30 }}
        className="relative w-full max-w-lg overflow-hidden rounded-t-[28px] border border-line-strong bg-ink-1 shadow-[var(--shadow-float)] sm:rounded-[28px]"
      >
        <div aria-hidden className="absolute inset-x-0 top-0 h-1" style={{ background: color, boxShadow: `0 0 24px ${color}` }} />
        <header className="flex items-start gap-3 p-5 pb-0">
          <div className="min-w-0 flex-1">
            <p className="text-[0.6875rem] font-semibold uppercase tracking-[0.16em]" style={{ color }}>
              {task.category} · {task.proof === "none" ? "instant" : `${task.proof} proof`}
            </p>
            <h2 id="proof-title" className="mt-1 font-display text-xl font-semibold leading-tight">
              {task.title}
            </h2>
            <p className="mt-1.5 text-sm text-text-2">{task.description}</p>
          </div>
          <button onClick={onClose} disabled={pending} className="grid size-9 shrink-0 place-items-center rounded-xl text-text-3 hover:bg-white/[0.06] hover:text-text-1" aria-label="Close">
            <X className="size-4" />
          </button>
        </header>

        <div className="p-5">
          <AnimatePresence mode="wait">
            {verdict && verdict.outcome !== "error" ? (
              <Result key="result" verdict={verdict} task={task} onClose={onClose} onRetry={() => setVerdict(null)} />
            ) : pending ? (
              <Verifying key="verifying" photo={preview} />
            ) : (
              <motion.div key="input" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
                {(wantsPhoto) && (
                  <div>
                    <input ref={fileRef} type="file" accept="image/*" capture="environment" className="sr-only" onChange={(e) => pick(e.target.files?.[0])} aria-label="Proof photo" />
                    {preview ? (
                      <div className="relative overflow-hidden rounded-2xl border border-line">
                        <Image src={preview} alt="Your proof photo" width={640} height={420} unoptimized className="max-h-72 w-full object-cover" />
                        <button onClick={() => fileRef.current?.click()} className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-xl bg-ink-0/80 px-3 py-1.5 text-xs font-medium backdrop-blur">
                          <RotateCcw className="size-3.5" aria-hidden /> Retake
                        </button>
                      </div>
                    ) : (
                      <button
                        onClick={() => fileRef.current?.click()}
                        onDragOver={(e) => e.preventDefault()}
                        onDrop={(e) => {
                          e.preventDefault();
                          pick(e.dataTransfer.files?.[0]);
                        }}
                        className="flex w-full flex-col items-center gap-3 rounded-2xl border border-dashed border-line-strong px-6 py-10 text-center transition-colors hover:border-accent/50 hover:bg-accent/[0.03]"
                      >
                        <span className="grid size-14 place-items-center rounded-2xl" style={{ background: `color-mix(in oklab, ${color} 14%, transparent)`, color }}>
                          {task.proof === "receipt" ? <ImageUp className="size-7" aria-hidden /> : <Camera className="size-7" aria-hidden />}
                        </span>
                        <span className="font-medium">{task.proof === "receipt" ? "Photograph your receipt" : "Take or upload a photo"}</span>
                        <span className="text-xs text-text-3">Location and camera data are stripped before it&apos;s stored. Only you and reviewers can see it.</span>
                      </button>
                    )}
                  </div>
                )}

                {(task.proof === "checkbox" || task.proof === "none") && (
                  <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl border border-line p-4 transition-colors hover:border-line-strong">
                    <input type="checkbox" checked={confirmed || task.proof === "none"} disabled={task.proof === "none"} onChange={(e) => setConfirmed(e.target.checked)} className="mt-0.5 size-5 accent-[var(--accent)]" />
                    <span className="text-sm text-text-2">
                      <span className="block font-medium text-text-1">I did this today</span>
                      {demo
                        ? "Self-declared tasks run on trust, backed by pattern checks."
                        : "Tick it, then attach the photo above — the picture is what a reviewer sees if it's ever checked."}
                    </span>
                  </label>
                )}

                {task.proof === "timer" && (
                  <div className="flex flex-col items-center gap-4 py-2">
                    <ProgressRing value={elapsed / required} size={150} stroke={9} color={color} label="Timer progress">
                      <span className="text-center">
                        <span className="block font-display text-3xl font-semibold tabular">
                          {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
                        </span>
                        <span className="text-xs text-text-3">of {Math.round(required / 60) || 1} min</span>
                      </span>
                    </ProgressRing>
                    {timerStart === null ? (
                      <Button variant="secondary" onClick={beginTimer}>
                        <Timer className="size-4" aria-hidden /> Start timer
                      </Button>
                    ) : (
                      <p className="text-center text-xs text-text-3">Keep this open while you go. The server records the start time, so the clock can&apos;t be fast-forwarded.</p>
                    )}
                    {demo && <p className="text-[0.6875rem] text-spark">Demo: the 20-minute walk is shortened to {required} seconds.</p>}
                  </div>
                )}

                {task.proof === "quiz" && (
                  <ol className="mt-3 space-y-4">
                    {quiz.map((item, qi) => (
                      <li key={qi}>
                        <p className="text-sm font-medium">
                          {qi + 1}. {item.q}
                        </p>
                        <div className="mt-2 grid gap-1.5">
                          {item.options.map((ans, ai) => (
                            <button
                              key={ai}
                              onClick={() => setAnswers((xs) => xs.map((x, i) => (i === qi ? ai : x)))}
                              aria-pressed={answers[qi] === ai}
                              className={cn(
                                "rounded-xl border px-3 py-2 text-left text-sm transition-colors",
                                answers[qi] === ai ? "border-accent/60 bg-accent/10 text-text-1" : "border-line text-text-2 hover:border-line-strong",
                              )}
                            >
                              {ans}
                            </button>
                          ))}
                        </div>
                      </li>
                    ))}
                  </ol>
                )}
                {(task.proof === "timer" || task.proof === "quiz") && (
                  <p className="mt-3 rounded-xl border border-line bg-ink-2/40 px-3 py-2 text-xs text-text-3">
                    {photo ? "Photo attached — it strengthens the record." : "A photo isn't required here, but attaching one strengthens the record."}
                  </p>
                )}

                {verdict?.outcome === "error" && <p role="alert" className="mt-4 rounded-xl border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">{verdict.message}</p>}

                <div className="mt-5 flex items-center justify-between gap-3 border-t border-line pt-4">
                  <span className="flex items-center gap-3 text-xs text-text-3">
                    {task.co2Grams > 0 && (
                      <span className="flex items-center gap-1">
                        <Leaf className="size-3.5" aria-hidden />
                        {formatCo2(task.co2Grams)} CO₂e
                      </span>
                    )}
                  </span>
                  <Button variant="spark" onClick={submit} disabled={!ready}>
                    Submit for +{task.spark} <SparkIcon className="size-3.5" />
                  </Button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </motion.div>
  );
}

function Verifying({ photo }: { photo: string | null }) {
  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="py-4 text-center" aria-live="polite">
      <div className="relative mx-auto h-44 w-full max-w-xs overflow-hidden rounded-2xl border border-line bg-ink-2">
        {photo && <Image src={photo} alt="" fill unoptimized className="object-cover opacity-60" />}
        <motion.div
          aria-hidden
          className="absolute inset-x-0 h-12 bg-gradient-to-b from-transparent via-accent/50 to-transparent"
          animate={{ top: ["-20%", "100%"] }}
          transition={{ duration: 1.4, repeat: Infinity, ease: "easeInOut" }}
        />
        <ScanLine className="absolute left-1/2 top-1/2 size-8 -translate-x-1/2 -translate-y-1/2 text-accent" aria-hidden />
      </div>
      <p className="mt-4 font-medium">Verifying…</p>
      <p className="mt-1 text-xs text-text-3">Checking the proof against the task</p>
    </motion.div>
  );
}

function Result({ verdict, task, onClose, onRetry }: { verdict: Exclude<ProofVerdict, { outcome: "error" }>; task: TodayTask; onClose: () => void; onRetry: () => void }) {
  const reduce = useReducedMotion();
  if (verdict.outcome === "verified") {
    return (
      <motion.div key="ok" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="relative py-6 text-center" aria-live="polite">
        {!reduce &&
          Array.from({ length: 14 }, (_, i) => (
            <motion.span
              key={i}
              aria-hidden
              className="absolute left-1/2 top-12"
              initial={{ x: 0, y: 0, opacity: 1 }}
              animate={{ x: Math.cos((i / 14) * Math.PI * 2) * 150, y: Math.sin((i / 14) * Math.PI * 2) * 90, opacity: 0 }}
              transition={{ duration: 1.2, ease: [0.16, 1, 0.3, 1] }}
            >
              <SparkIcon className="size-3.5" />
            </motion.span>
          ))}
        <motion.span
          initial={reduce ? false : { scale: 0.3, rotate: -30 }}
          animate={{ scale: 1, rotate: 0 }}
          transition={{ type: "spring", stiffness: 380, damping: 14 }}
          className="mx-auto grid size-16 place-items-center rounded-full bg-accent text-accent-ink shadow-[0_0_50px_var(--accent-glow)]"
        >
          <Check className="size-8" strokeWidth={3} aria-hidden />
        </motion.span>
        <p className="mt-5 font-display text-3xl font-semibold">
          <span className="text-spark">+{verdict.spark}</span> Spark
        </p>
        <p className="mt-1 text-sm text-text-2">
          Verified{verdict.confidence !== null ? ` · AI confidence ${verdict.confidence.toFixed(2)}` : ""}
          {task.co2Grams > 0 ? ` · ${formatCo2(task.co2Grams)} CO₂e averted` : ""}
        </p>
        {verdict.aiReason && (
          <p className="mx-auto mt-3 max-w-sm text-xs leading-relaxed text-text-3">
            <ScanLine className="mr-1 inline size-3.5" aria-hidden /> Why it passed: {verdict.aiReason}
          </p>
        )}        {verdict.demo && <p className="mt-2 text-[0.6875rem] text-spark">Demo verdict — the live app verifies on the server.</p>}
        <Button className="mt-6" onClick={onClose}>
          Done
        </Button>
      </motion.div>
    );
  }
  if (verdict.outcome === "review") {
    return (
      <motion.div key="review" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-6 text-center">
        <span className="mx-auto grid size-16 place-items-center rounded-full bg-info/15 text-info">
          <ScanLine className="size-8" aria-hidden />
        </span>
        <p className="mt-5 font-display text-2xl font-semibold">Under review</p>
        <p className="mx-auto mt-2 max-w-sm text-sm text-text-2">{verdict.message}</p>
        {verdict.aiReason && (
          <p className="mx-auto mt-3 max-w-sm rounded-xl border border-info/20 bg-info/[0.06] px-3 py-2 text-xs leading-relaxed text-text-3">
            What the first check saw: {verdict.aiReason}
          </p>
        )}
        <Button className="mt-6" onClick={onClose}>
          Got it
        </Button>
      </motion.div>
    );
  }
  return (
    <motion.div key="rejected" initial={{ opacity: 0 }} animate={{ opacity: 1 }} className="py-6 text-center">
      <span className="mx-auto grid size-16 place-items-center rounded-full bg-danger/15 text-danger">
        <X className="size-8" aria-hidden />
      </span>
      <p className="mt-5 font-display text-2xl font-semibold">Not accepted</p>
      <p className="mx-auto mt-2 max-w-sm rounded-xl border border-danger/25 bg-danger/[0.07] px-3 py-2.5 text-sm leading-relaxed text-text-1">
        {verdict.reason}
      </p>
      {verdict.aiGenerated && (
        <p className="mx-auto mt-2 max-w-sm text-xs text-danger">Detected as AI-generated or edited · confidence {verdict.aiConfidence?.toFixed(2) ?? "—"}</p>
      )}
      <div className="mt-6 flex justify-center gap-2">
        <Button variant="ghost" onClick={onClose}>
          Close
        </Button>
        {verdict.resubmit && <Button onClick={onRetry}>Try again — it&apos;s free</Button>}
      </div>
    </motion.div>
  );
}
