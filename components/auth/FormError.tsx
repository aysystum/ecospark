"use client";

import { AnimatePresence, motion } from "motion/react";

export function FormError({ message }: { message?: string | null }) {
  return (
    <AnimatePresence>
      {message && (
        <motion.p
          key={message}
          initial={{ opacity: 0, height: 0 }}
          animate={{ opacity: 1, height: "auto" }}
          exit={{ opacity: 0, height: 0 }}
          role="alert"
          className="overflow-hidden rounded-[var(--radius-sm)] border border-danger/30 bg-danger/10 px-3 py-2.5 text-sm text-danger"
        >
          {message}
        </motion.p>
      )}
    </AnimatePresence>
  );
}
