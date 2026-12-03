"use client";
import React from "react";


/* ─────────────────────────────────────────────
   Vignette — sombra perimetral tipo pergamino
   ───────────────────────────────────────────── */
export function Vignette() {
  return (
    <div
      className="pointer-events-none fixed inset-0 z-[45]"
      style={{
        background: `radial-gradient(ellipse at center, transparent 50%, var(--bg-main) 100%)`,
        opacity: 0.55,
      }}
    />
  );
}


