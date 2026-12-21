"use client";

import { motion, useReducedMotion } from "motion/react";

type RiseProps = { children: React.ReactNode; delay?: number; className?: string };

export function Rise({ children, delay = 0, className }: RiseProps): React.JSX.Element {
  const reduce = useReducedMotion();
  return (
    <motion.div
      data-motion-effect=""
      className={className}
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={reduce ? { duration: 0 } : { type: "spring", bounce: 0, duration: 0.7, delay }}
    >
      {children}
    </motion.div>
  );
}
