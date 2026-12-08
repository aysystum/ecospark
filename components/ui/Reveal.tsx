"use client";

import { motion, useReducedMotion, type HTMLMotionProps } from "motion/react";

/**
 * Scroll-linked entrance choreography (§9.2, §24.1): elements rise out of a
 * soft blur on a stagger. Nothing pops in; nothing arrives all at once.
 */
export function Reveal({ delay = 0, y = 18, children, ...rest }: HTMLMotionProps<"div"> & { delay?: number; y?: number }) {
  const reduce = useReducedMotion();
  if (reduce) return <motion.div {...rest}>{children}</motion.div>;
  return (
    <motion.div
      initial={{ opacity: 0, y, filter: "blur(8px)" }}
      whileInView={{ opacity: 1, y: 0, filter: "blur(0px)" }}
      viewport={{ once: true, margin: "0px 0px -12% 0px" }}
      transition={{ type: "spring", stiffness: 120, damping: 22, mass: 0.9, delay }}
      {...rest}
    >
      {children}
    </motion.div>
  );
}
