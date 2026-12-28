"use client";

// 統一介面動畫的彈簧設定，沿用作業系統的減少動態效果偏好。

import { MotionConfig, type Transition } from "motion/react";
import type { ReactNode } from "react";

export const interfaceSpring = { type: "spring", duration: 0.32, bounce: 0 } satisfies Transition;

export function MotionProvider({ children }: { children: ReactNode }) {
  return <MotionConfig reducedMotion="user" transition={interfaceSpring}>{children}</MotionConfig>;
}
