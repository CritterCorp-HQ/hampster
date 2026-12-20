/**
 * "Cover fotografieren" (HAM-16): the camera with a live outline of the cover, then a review with
 * four draggable corners and the straightened result. OpenCV.js finds the corners; without it the
 * corners start on the media type's frame and are set by hand.
 */
import {
  autoLevels,
  type Corners,
  defaultFrame,
  estimateRatio,
  outputSize,
  snapRatio,
  validCorners,
  warpPerspective,
} from "@hampster/core";
import { Box, Button, Group, Modal, Stack, Text } from "@mantine/core";
import { IconCamera, IconRotateClockwise } from "@tabler/icons-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { CameraOff, CameraSelect, useCamera } from "../capture/use-camera.tsx";
import OpenCvWorker from "./opencv-worker.ts?worker";

const DETECT_WIDTH = 480;
const DETECT_INTERVAL_MS = 300;
const PREVIEW_SIDE = 360;
const RESULT_SIDE = 1600;
const JPEG_QUALITY = 0.9;

interface Still {
  canvas: HTMLCanvasElement;
  data: ImageData;
  url: string;
}

const cornersPath = (corners: Corners) =>
  `${corners.map((p, i) => `${i ? "L" : "M"}${p.x},${p.y}`).join(" ")} Z`;

/** The straightened, levelled picture of the corners, `side` px on the longer side at most. */
function render(still: Still, corners: Corners, turns: number, side: number) {
  const [tl, tr, br, bl] = corners;
  const longest = Math.max(
    Math.hypot(tl.x - tr.x, tl.y - tr.y),
    Math.hypot(bl.x - br.x, bl.y - br.y),
    Math.hypot(tl.x - bl.x, tl.y - bl.y),
    Math.hypot(tr.x - br.x, tr.y - br.y),
  );
  const { width, height } = outputSize(
    snapRatio(estimateRatio(corners)),
    Math.min(side, Math.ceil(longest)),
  );
  const pixels = warpPerspective(still.data, corners, width, height);
  autoLevels(pixels);
  const flat = document.createElement("canvas");
  flat.width = width;
  flat.height = height;
  flat
    .getContext("2d")
    ?.putImageData(new ImageData(new Uint8ClampedArray(pixels), width, height), 0, 0);
  if (turns % 4 === 0) return flat;
  const turned = document.createElement("canvas");
  const odd = turns % 2 === 1;
  turned.width = odd ? height : width;
  turned.height = odd ? width : height;
  const context = turned.getContext("2d");
  if (context) {
    context.translate(turned.width / 2, turned.height / 2);
    context.rotate((turns % 4) * (Math.PI / 2));
    context.drawImage(flat, -width / 2, -height / 2);
  }
  return turned;
}

export function CoverPhotoDialog({
  opened,
  onClose,
  type,
  onAccept,
}: {
  opened: boolean;
  onClose: () => void;
  type: string;
  /** The photo as a JPEG file. */
  onAccept: (file: File) => void;
}) {
  const { t } = useTranslation();
  return (
    <Modal opened={opened} onClose={onClose} title={t("coverPhoto.title")} size="xl" centered>
      {/* Mounted only while open: the camera is on only then, and OpenCV.js loads only then. */}
      {opened && <CoverPhoto type={type} onAccept={onAccept} />}
    </Modal>
  );
}

function CoverPhoto({ type, onAccept }: { type: string; onAccept: (file: File) => void }) {
  const { t } = useTranslation();
  const camera = useCamera(1920);
  const { video, status } = camera;
  const [cv, setCv] = useState<Worker | null>(null);
  const [live, setLive] = useState<Corners | null>(null);
  const [size, setSize] = useState({ width: 4, height: 3 });
  const [still, setStill] = useState<Still | null>(null);
  const [corners, setCorners] = useState<Corners | null>(null);
  const [turns, setTurns] = useState(0);

  useEffect(() => {
    const worker = new OpenCvWorker();
    worker.onmessage = ({ data }) => {
      if (data === "ready") setCv(worker);
    };
    worker.onerror = () => setCv(null);
    return () => worker.terminate();
  }, []);

  // Live outline: a few times a second on a downscaled frame.
  useEffect(() => {
    if (!cv || status !== "running" || still) return;
    const element = video.current;
    if (!element) return;
    const canvas = document.createElement("canvas");
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      if (element.readyState < 2 || !element.videoWidth) return;
      const scale = DETECT_WIDTH / element.videoWidth;
      canvas.width = DETECT_WIDTH;
      canvas.height = Math.round(element.videoHeight * scale);
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (!context) return;
      context.drawImage(element, 0, 0, canvas.width, canvas.height);
      cv.onmessage = ({ data: found }: MessageEvent<Corners | null>) => {
        busy = false;
        setLive(found && (found.map((p) => ({ x: p.x / scale, y: p.y / scale })) as Corners));
      };
      cv.postMessage(context.getImageData(0, 0, canvas.width, canvas.height));
      busy = true;
      setSize({ width: element.videoWidth, height: element.videoHeight });
    }, DETECT_INTERVAL_MS);
    return () => {
      clearInterval(timer);
      cv.onmessage = null;
    };
  }, [cv, status, still, video]);

  const shoot = useCallback(() => {
    const element = video.current;
    if (!element?.videoWidth) return;
    const canvas = document.createElement("canvas");
    canvas.width = element.videoWidth;
    canvas.height = element.videoHeight;
    const context = canvas.getContext("2d", { willReadFrequently: true });
    if (!context) return;
    context.drawImage(element, 0, 0);
    const data = context.getImageData(0, 0, canvas.width, canvas.height);
    canvas.toBlob(
      (blob) => {
        if (!blob) return;
        setSize({ width: canvas.width, height: canvas.height });
        setCorners(live ?? defaultFrame(type, canvas.width, canvas.height));
        setTurns(0);
        setStill({ canvas, data, url: URL.createObjectURL(blob) });
      },
      "image/jpeg",
      0.8,
    );
  }, [video, live, type]);

  useEffect(() => {
    if (!still) return;
    return () => URL.revokeObjectURL(still.url);
  }, [still]);

  // Space takes the photo, like the shutter button.
  useEffect(() => {
    if (still || status !== "running") return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (
        event.code !== "Space" ||
        target?.closest("input, select, textarea, button, [role=option]")
      )
        return;
      event.preventDefault();
      shoot();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [still, status, shoot]);

  if (status === "denied" || status === "unavailable") return <CameraOff status={status} />;

  if (still && corners)
    return (
      <Review
        still={still}
        corners={corners}
        turns={turns}
        onCorners={setCorners}
        onTurn={() => setTurns((n) => (n + 1) % 4)}
        onRetake={() => {
          setStill(null);
          setLive(null);
        }}
        onAccept={onAccept}
      />
    );

  return (
    <Stack gap="xs">
      <Box
        style={{
          position: "relative",
          background: "#000",
          borderRadius: "var(--mantine-radius-md)",
          overflow: "hidden",
          aspectRatio: `${size.width} / ${size.height}`,
        }}
      >
        <video
          ref={video}
          muted
          playsInline
          aria-label={t("capture.camera.label")}
          style={{ width: "100%", height: "100%", display: "block", transform: "none" }}
        />
        {live && (
          <svg
            aria-hidden="true"
            viewBox={`0 0 ${size.width} ${size.height}`}
            preserveAspectRatio="none"
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
          >
            <path
              d={cornersPath(live)}
              fill="none"
              stroke="var(--mantine-primary-color-filled)"
              strokeWidth={size.width / 200}
            />
          </svg>
        )}
      </Box>
      <CameraSelect camera={camera} />
      <Group justify="space-between">
        <Text size="xs" c="dimmed">
          {cv ? t("coverPhoto.hint") : t("coverPhoto.hintManual")}
        </Text>
        <Button
          leftSection={<IconCamera size={16} />}
          onClick={shoot}
          disabled={status !== "running"}
        >
          {t("coverPhoto.shutter")}
        </Button>
      </Group>
    </Stack>
  );
}

function Review({
  still,
  corners,
  turns,
  onCorners,
  onTurn,
  onRetake,
  onAccept,
}: {
  still: Still;
  corners: Corners;
  turns: number;
  onCorners: (corners: Corners) => void;
  onTurn: () => void;
  onRetake: () => void;
  onAccept: (file: File) => void;
}) {
  const { t } = useTranslation();
  const { width, height } = still.data;
  const svg = useRef<SVGSVGElement>(null);
  const preview = useRef<HTMLCanvasElement>(null);
  const valid = validCorners(corners, width, height);

  useEffect(() => {
    const target = preview.current;
    if (!target || !valid) return;
    try {
      const result = render(still, corners, turns, PREVIEW_SIDE);
      target.width = result.width;
      target.height = result.height;
      target.getContext("2d")?.drawImage(result, 0, 0);
    } catch {
      // Degenerate corners: keep the last preview.
    }
  }, [still, corners, turns, valid]);

  const drag = (index: number) => (event: React.PointerEvent<SVGCircleElement>) => {
    const element = svg.current;
    const matrix = element?.getScreenCTM();
    if (!element || !matrix) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const move = (e: PointerEvent) => {
      const point = new DOMPoint(e.clientX, e.clientY).matrixTransform(matrix.inverse());
      const next = [...corners] as Corners;
      next[index] = {
        x: Math.min(width, Math.max(0, point.x)),
        y: Math.min(height, Math.max(0, point.y)),
      };
      onCorners(next);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const accept = () => {
    const result = render(still, corners, turns, RESULT_SIDE);
    result.toBlob(
      (blob) => blob && onAccept(new File([blob], "cover.jpg", { type: "image/jpeg" })),
      "image/jpeg",
      JPEG_QUALITY,
    );
  };

  const radius = Math.max(width, height) / 70;
  return (
    <Stack gap="sm">
      <Group align="flex-start" wrap="wrap" gap="md" grow>
        <Box style={{ flex: "2 1 320px", position: "relative", touchAction: "none" }}>
          <img src={still.url} alt="" style={{ width: "100%", display: "block" }} />
          <svg
            ref={svg}
            viewBox={`0 0 ${width} ${height}`}
            role="img"
            aria-label={t("coverPhoto.corners")}
            style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}
          >
            <path
              d={cornersPath(corners)}
              fill="none"
              stroke="var(--mantine-primary-color-filled)"
              strokeWidth={radius / 3}
            />
            {corners.map((p, i) => (
              <circle
                // biome-ignore lint/suspicious/noArrayIndexKey: the four corners are fixed positions
                key={i}
                cx={p.x}
                cy={p.y}
                r={radius}
                fill="var(--mantine-primary-color-filled)"
                fillOpacity={0.6}
                stroke="#fff"
                strokeWidth={radius / 5}
                style={{ cursor: "grab" }}
                onPointerDown={drag(i)}
              />
            ))}
          </svg>
        </Box>
        <Stack gap="xs" align="center" style={{ flex: "1 1 160px" }}>
          <Text size="xs" c="dimmed">
            {t("coverPhoto.result")}
          </Text>
          <canvas
            ref={preview}
            aria-label={t("coverPhoto.result")}
            style={{
              maxWidth: "100%",
              maxHeight: PREVIEW_SIDE,
              background: "var(--mantine-color-gray-1)",
            }}
          />
        </Stack>
      </Group>
      <Group justify="space-between">
        <Group gap="xs">
          <Button variant="default" onClick={onRetake}>
            {t("coverPhoto.retake")}
          </Button>
          <Button
            variant="default"
            leftSection={<IconRotateClockwise size={16} />}
            onClick={onTurn}
          >
            {t("coverPhoto.rotate")}
          </Button>
        </Group>
        <Button onClick={accept} disabled={!valid}>
          {t("coverPhoto.accept")}
        </Button>
      </Group>
    </Stack>
  );
}
