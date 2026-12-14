/** The short sounds of capture: one for a recognised code, a lower one for an invalid code. */
import { useCallback, useRef, useState } from "react";

const MUTED_KEY = "hampster.captureMuted";

function readMuted(): boolean {
  try {
    return localStorage.getItem(MUTED_KEY) === "1";
  } catch {
    return false;
  }
}

export function useBeep() {
  const [muted, setMuted] = useState(readMuted);
  const mutedRef = useRef(muted);
  const context = useRef<AudioContext | null>(null);

  const play = useCallback((kind: "ok" | "error") => {
    if (mutedRef.current) return;
    try {
      context.current ??= new AudioContext();
      const audio = context.current;
      void audio.resume();
      const oscillator = audio.createOscillator();
      const gain = audio.createGain();
      oscillator.frequency.value = kind === "ok" ? 1200 : 300;
      oscillator.type = kind === "ok" ? "sine" : "square";
      gain.gain.setValueAtTime(0.15, audio.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.12);
      oscillator.connect(gain).connect(audio.destination);
      oscillator.start();
      oscillator.stop(audio.currentTime + 0.14);
    } catch {
      // No audio: the frame still shows the result.
    }
  }, []);

  const toggle = useCallback(() => {
    const next = !mutedRef.current;
    mutedRef.current = next;
    setMuted(next);
    try {
      localStorage.setItem(MUTED_KEY, next ? "1" : "0");
    } catch {
      // Only a convenience.
    }
  }, []);

  return { muted, toggle, play };
}
