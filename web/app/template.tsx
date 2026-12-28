"use client";

// 提供切換頁面時的淡入與微幅位移動畫，動態偏好由全站設定統一管理。

import { motion } from "motion/react";
import type { ReactNode } from "react";

export default function Template({ children }: { children: ReactNode }) {
  return (
    <motion.div className="page-content" initial={{ opacity: .86, y: 6 }} animate={{ opacity: 1, y: 0 }}>
      {children}
    </motion.div>
  );
}
