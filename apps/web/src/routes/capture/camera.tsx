/** The camera of "Erfassen": keeps the picture open, recognises codes and hands each one over once. */
import { debounceFrame, initialDebounce } from "@hampster/core";
import { Alert, Box, Select, Stack, Text } from "@mantine/core";
import { IconCameraOff } from "@tabler/icons-react";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type CodeDetector, createDetector } from "./detector.ts";

const DEVICE_KEY = "hampster.cameraDevice";
const FRAME_INTERVAL_MS = 100;

function stop(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

type Status = "starting" | "running" | "denied" | "unavailable";

function readDevice(): string | null {
  try {
    return localStorage.getItem(DEVICE_KEY);
  } catch {
    return null;
  }
}

/** Whether this page is in front: the camera is off in a background tab. */
function usePageVisible() {
  const [visible, setVisible] = useState(() => document.visibilityState === "visible");
  useEffect(() => {
    const update = () => setVisible(document.visibilityState === "visible");
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return visible;
}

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
  const visible = usePageVisible();
  const video = useRef<HTMLVideoElement>(null);
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [status, setStatus] = useState<Status>("starting");
  const [devices, setDevices] = useState<{ value: string; label: string }[]>([]);
  const [deviceId, setDeviceId] = useState<string | null>(readDevice);

  useEffect(() => {
    if (!visible) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus("unavailable");
      return;
    }
    let cancelled = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    setStatus("starting");

    (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: 1280 } }
            : { facingMode: "environment", width: { ideal: 1280 } },
          audio: false,
        });
      } catch (error) {
        const name = (error as { name?: string }).name;
        // A remembered camera that is gone: fall back to the default one.
        if (
          !cancelled &&
          deviceId &&
          (name === "OverconstrainedError" || name === "NotFoundError")
        ) {
          setDeviceId(null);
          return;
        }
        if (!cancelled)
          setStatus(
            name === "NotAllowedError" || name === "SecurityError" ? "denied" : "unavailable",
          );
        return;
      }
      if (cancelled) {
        stop(stream);
        return;
      }
      const element = video.current;
      if (!element) return;
      element.srcObject = stream;
      await element.play().catch(() => undefined);
      // Labels are only available once permission is granted.
      const all = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (cancelled) return;
      setDevices(
        all
          .filter((device) => device.kind === "videoinput")
          .map((device, i) => ({ value: device.deviceId, label: device.label || `${i + 1}` })),
      );
      setStatus("running");

      let detector: CodeDetector;
      try {
        detector = await createDetector();
      } catch {
        if (!cancelled) setStatus("unavailable");
        return;
      }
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
      if (stream) stop(stream);
      if (video.current) video.current.srcObject = null;
    };
  }, [deviceId, visible]);

  const choose = (value: string | null) => {
    setDeviceId(value);
    try {
      if (value) localStorage.setItem(DEVICE_KEY, value);
      else localStorage.removeItem(DEVICE_KEY);
    } catch {
      // Only a convenience.
    }
  };

  if (status === "denied" || status === "unavailable")
    return (
      <Alert color="info" icon={<IconCameraOff size={16} />} title={t("capture.camera.offTitle")}>
        <Text size="sm">
          {t(status === "denied" ? "capture.camera.denied" : "capture.camera.unavailable")}
        </Text>
      </Alert>
    );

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
      {devices.length > 1 && (
        <Select
          size="xs"
          aria-label={t("capture.camera.choose")}
          data={devices}
          value={deviceId ?? devices[0]?.value ?? null}
          allowDeselect={false}
          onChange={choose}
        />
      )}
    </Stack>
  );
}
