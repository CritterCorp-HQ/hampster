/** The camera of "Erfassen": keeps the picture open, recognises codes and hands each one over once. */
import { debounceFrame, initialDebounce } from "@hampster/core";
import { Box, Stack } from "@mantine/core";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { type CodeDetector, createDetector } from "./detector.ts";
import { CameraOff, CameraSelect, useCamera } from "./use-camera.tsx";

const FRAME_INTERVAL_MS = 100;

export function Camera({
  onCode,
  frameColor,
}: {
  /** A code that passed the debounce, as the detector read it. */
  onCode: (code: string) => void;
  /** Colour of the frame around the picture (a CSS colour). */
  frameColor: string;
}) {
  const { t } = useTranslation();
  const camera = useCamera(1280);
  const { video, status, setStatus } = camera;
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;

  useEffect(() => {
    if (status !== "running") return;
    const element = video.current;
    if (!element) return;
    let cancelled = false;
    let timer: ReturnType<typeof setInterval> | undefined;

    (async () => {
      let detector: CodeDetector;
      try {
        detector = await createDetector();
      } catch {
        if (!cancelled) setStatus("unavailable");
        return;
      }
      if (cancelled) return;
      let state = initialDebounce();
      let busy = false;
      timer = setInterval(async () => {
        if (busy || cancelled || element.readyState < 2) return;
        busy = true;
        try {
          const code = await detector.detect(element).catch(() => null);
          if (cancelled) return;
          const step = debounceFrame(state, code, performance.now());
          state = step.state;
          if (step.recognised) onCodeRef.current(step.recognised);
        } finally {
          busy = false;
        }
      }, FRAME_INTERVAL_MS);
    })();

    return () => {
      cancelled = true;
      if (timer) clearInterval(timer);
    };
  }, [status, video, setStatus]);

  if (status === "denied" || status === "unavailable") return <CameraOff status={status} />;

  return (
    <Stack gap="xs">
      <Box
        style={{
          border: `4px solid ${frameColor}`,
          borderRadius: "var(--mantine-radius-md)",
          overflow: "hidden",
          background: "#000",
          aspectRatio: "4 / 3",
          transition: "border-color 150ms",
        }}
      >
        <video
          ref={video}
          muted
          playsInline
          aria-label={t("capture.camera.label")}
          style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
        />
      </Box>
      <CameraSelect camera={camera} />
    </Stack>
  );
}
