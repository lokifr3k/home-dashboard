import { useThree } from "@react-three/fiber";
import { useEffect } from "react";

export const calm = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * Keeps the scene drawing for motion that never ends, such as a fan. Thirty
 * frames a second look smooth here and use half the battery of sixty.
 */
export function useAmbient(active: boolean) {
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    if (!active || calm.matches) return;
    const timer = setInterval(() => document.hidden || invalidate(), 33);
    return () => clearInterval(timer);
  }, [active, invalidate]);
}

export const easeStep = (delta: number, speed: number) => 1 - Math.exp(-Math.min(delta, 0.05) * speed);
