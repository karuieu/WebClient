"use client";

import * as React from "react";
import { useInView, type UseInViewOptions } from "motion/react";
import { IN_VIEW_MARGIN } from "@/components/motion/config";

interface UseIsInViewOptions {
  inView?: boolean;
  inViewOnce?: boolean;
  inViewMargin?: UseInViewOptions["margin"];
}

function useIsInView<T extends HTMLElement = HTMLElement>(
  ref: React.Ref<T> | undefined,
  options: UseIsInViewOptions = {}
): { ref: React.RefObject<T | null>; isInView: boolean; } {
  const {
    inView,
    inViewOnce = true,
    inViewMargin = IN_VIEW_MARGIN,
  } = options;

  const localRef = React.useRef<T>(null);
  React.useImperativeHandle(ref, () => localRef.current as T);

  const inViewResult = useInView(localRef, {
    once: inViewOnce,
    margin: inViewMargin,
  });

  const isInView = !inView || inViewResult;

  return { ref: localRef, isInView };
}

export { useIsInView, type UseIsInViewOptions };
