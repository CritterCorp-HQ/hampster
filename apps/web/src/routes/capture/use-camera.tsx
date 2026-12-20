/**
 * The camera stream shared by "Erfassen" and the cover photo: opens the chosen camera, remembers
 * the choice, lets go of it in a background tab and reports why it isn't there.
 */
import { Alert, Select, Text } from "@mantine/core";
import { IconCameraOff } from "@tabler/icons-react";
import { type RefObject, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

const DEVICE_KEY = "hampster.cameraDevice";

export type CameraStatus = "starting" | "running" | "denied" | "unavailable";

function stop(stream: MediaStream) {
  for (const track of stream.getTracks()) track.stop();
}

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

export interface CameraState {
  video: RefObject<HTMLVideoElement | null>;
  status: CameraStatus;
  setStatus: (status: CameraStatus) => void;
  devices: { value: string; label: string }[];
  deviceId: string | null;
  choose: (value: string | null) => void;
}

/** `width` is the picture width asked for (the camera gives what it can). */
export function useCamera(width: number): CameraState {
  const visible = usePageVisible();
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState<CameraStatus>("starting");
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
    setStatus("starting");

    (async () => {
      try {
        // Never mirrored: the picture is what the camera sees.
        stream = await navigator.mediaDevices.getUserMedia({
          video: deviceId
            ? { deviceId: { exact: deviceId }, width: { ideal: width } }
            : { facingMode: "environment", width: { ideal: width } },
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
    })();

    return () => {
      cancelled = true;
      if (stream) stop(stream);
      if (video.current) video.current.srcObject = null;
    };
  }, [deviceId, visible, width]);

  const choose = (value: string | null) => {
    setDeviceId(value);
    try {
      if (value) localStorage.setItem(DEVICE_KEY, value);
      else localStorage.removeItem(DEVICE_KEY);
    } catch {
      // Only a convenience.
    }
  };

  return { video, status, setStatus, devices, deviceId, choose };
}

/** The message for a camera that isn't there (no permission, no device, no HTTPS). */
export function CameraOff({ status }: { status: "denied" | "unavailable" }) {
  const { t } = useTranslation();
  return (
    <Alert color="info" icon={<IconCameraOff size={16} />} title={t("capture.camera.offTitle")}>
      <Text size="sm">
        {t(status === "denied" ? "capture.camera.denied" : "capture.camera.unavailable")}
      </Text>
    </Alert>
  );
}

/** The camera switch, shown when there is more than one. */
export function CameraSelect({ camera }: { camera: CameraState }) {
  const { t } = useTranslation();
  if (camera.devices.length < 2) return null;
  return (
    <Select
      size="xs"
      aria-label={t("capture.camera.choose")}
      data={camera.devices}
      value={camera.deviceId ?? camera.devices[0]?.value ?? null}
      allowDeselect={false}
      onChange={camera.choose}
    />
  );
}
