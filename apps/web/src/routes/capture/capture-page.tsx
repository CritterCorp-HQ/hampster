/** "Erfassen": codes in, one after the other, without a click per item (HAM-3). */
import { CONDITIONS, normalizeBarcode, SCAN_TYPES, type ScanType } from "@hampster/core";
import {
  ActionIcon,
  Alert,
  Anchor,
  Badge,
  Button,
  Card,
  Collapse,
  Group,
  Select,
  SimpleGrid,
  Stack,
  Text,
  TextInput,
  Title,
  UnstyledButton,
} from "@mantine/core";
import {
  IconAlertTriangle,
  IconCheck,
  IconChevronDown,
  IconChevronRight,
  IconVolume,
  IconVolumeOff,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Cover } from "../catalog/cover.tsx";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import { useBeep } from "./beep.ts";
import { Camera } from "./camera.tsx";
import { type ScanItem, scansQuery, useCaptureMutations } from "./capture-api.ts";
import { ScanStatusBadge } from "./scan-status.tsx";

type Flash = "pending" | "added" | "queue" | "error" | null;

/** The frame around the camera picture: green = added, yellow = queue, red = invalid or error. */
const FRAME_COLORS: Record<NonNullable<Flash> | "idle", string> = {
  idle: "var(--mantine-color-default-border)",
  pending: "var(--cc-info)",
  added: "var(--cc-success)",
  queue: "var(--cc-warning)",
  error: "var(--cc-danger)",
};
const FLASH_MS = 1500;
const OPEN = ["waiting", "processing"];
const TYPE_KEY = "hampster.captureType";

/** The type choice is remembered per browser (ADR 0107). */
function readType(): ScanType {
  try {
    const stored = localStorage.getItem(TYPE_KEY);
    return (SCAN_TYPES as readonly (string | null)[]).includes(stored)
      ? (stored as ScanType)
      : "auto";
  } catch {
    return "auto";
  }
}

export function CapturePage() {
  const { t } = useTranslation();
  const workspaceId = useWorkspaceId();
  const workspace = useCurrentWorkspace();
  const scans = useQuery(scansQuery(workspaceId));
  const { scan, undo } = useCaptureMutations(workspaceId);

  const [code, setCode] = useState("");
  const [error, setError] = useState(false);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [condition, setCondition] = useState<string | null>(null);
  const [acquiredOn, setAcquiredOn] = useState("");
  const [type, setType] = useState<ScanType>(readType);
  const input = useRef<HTMLInputElement>(null);
  const beep = useBeep();
  const [flash, setFlash] = useState<Flash>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // The scans of this screen whose outcome the frame still has to show.
  const awaiting = useRef(new Set<string>());
  const [cameraInvalid, setCameraInvalid] = useState<string | null>(null);

  const show = useCallback((next: NonNullable<Flash>) => {
    clearTimeout(flashTimer.current);
    setFlash(next);
    if (next !== "pending") flashTimer.current = setTimeout(() => setFlash(null), FLASH_MS);
  }, []);
  useEffect(() => () => clearTimeout(flashTimer.current), []);

  /** Stores a code (from the field or the camera); the scan itself is processed in the background. */
  const capture = (raw: string): boolean => {
    const normalized = normalizeBarcode(raw);
    if (!normalized) {
      beep.play("error");
      show("error");
      return false;
    }
    beep.play("ok");
    show("pending");
    scan.mutate(
      { code: normalized, condition, acquiredOn: acquiredOn || null, type },
      {
        onSuccess: ({ id }) => awaiting.current.add(id),
        onError: () => {
          beep.play("error");
          show("error");
        },
      },
    );
    return true;
  };

  // The frame follows the outcome of the latest scan.
  useEffect(() => {
    for (const item of scans.data?.items ?? []) {
      if (!awaiting.current.has(item.id) || OPEN.includes(item.status)) continue;
      awaiting.current.delete(item.id);
      show(item.status === "added" ? "added" : "queue");
    }
  }, [scans.data, show]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!capture(code)) return setError(true);
    setError(false);
    setCode("");
    input.current?.focus();
  };

  const onCameraCode = (raw: string) => {
    setCameraInvalid(capture(raw) ? null : raw);
  };

  if (workspace?.role === "viewer") return null;
  const items = scans.data?.items ?? [];
  return (
    <Stack gap="lg">
      <Title order={2}>{t("capture.title")}</Title>
      {scans.data?.allSourcesDisabled && (
        <Alert color="warning" icon={<IconAlertTriangle size={16} />}>
          <Group gap="xs">
            <Text size="sm">{t("capture.allSourcesDisabled")}</Text>
            {workspace?.role === "owner" && (
              <Anchor
                size="sm"
                renderRoot={(props) => (
                  <Link
                    to="/workspaces/$workspaceId/settings"
                    params={{ workspaceId }}
                    {...props}
                  />
                )}
              >
                {t("capture.toSettings")}
              </Anchor>
            )}
          </Group>
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 2 }} spacing="lg" style={{ alignItems: "start" }}>
        <Card withBorder padding="lg">
          <Stack gap="md">
            <Camera onCode={onCameraCode} frameColor={FRAME_COLORS[flash ?? "idle"]} />
            <Group justify="space-between" wrap="nowrap" align="flex-start">
              <Text size="xs" c={cameraInvalid ? "ink" : "dimmed"}>
                {cameraInvalid
                  ? t("capture.camera.invalid", { code: cameraInvalid })
                  : t("capture.camera.hint")}
              </Text>
              <ActionIcon
                variant="subtle"
                onClick={beep.toggle}
                aria-label={t(beep.muted ? "capture.sound.on" : "capture.sound.off")}
                aria-pressed={beep.muted}
              >
                {beep.muted ? <IconVolumeOff size={18} /> : <IconVolume size={18} />}
              </ActionIcon>
            </Group>
            <form onSubmit={submit}>
              <TextInput
                ref={input}
                label={t("capture.code")}
                description={t("capture.codeHint")}
                inputMode="numeric"
                autoComplete="off"
                value={code}
                error={
                  error
                    ? t("edition.invalidBarcode")
                    : scan.isError
                      ? t("capture.failed")
                      : undefined
                }
                onChange={(e) => {
                  setCode(e.currentTarget.value);
                  setError(false);
                }}
              />
            </form>
            <div>
              <UnstyledButton
                onClick={() => setDefaultsOpen((open) => !open)}
                aria-expanded={defaultsOpen}
              >
                <Group gap={4}>
                  {defaultsOpen ? <IconChevronDown size={14} /> : <IconChevronRight size={14} />}
                  <Text size="sm" fw={500}>
                    {t("capture.defaults")}
                  </Text>
                  {(condition || acquiredOn || type !== "auto") && (
                    <Badge size="xs" color="success" leftSection={<IconCheck size={12} />}>
                      {t("capture.defaultsSet")}
                    </Badge>
                  )}
                </Group>
              </UnstyledButton>
              <Collapse expanded={defaultsOpen}>
                <Stack gap="sm" mt="sm">
                  <Text size="xs" c="dimmed">
                    {t("capture.defaultsHint")}
                  </Text>
                  <Select
                    label={t("capture.type.label")}
                    description={t("capture.type.hint")}
                    allowDeselect={false}
                    value={type}
                    data={SCAN_TYPES.map((value) => ({
                      value,
                      label: t(`capture.type.${value}`),
                    }))}
                    onChange={(value) => {
                      const next = (value ?? "auto") as ScanType;
                      setType(next);
                      try {
                        localStorage.setItem(TYPE_KEY, next);
                      } catch {
                        // Only a convenience.
                      }
                    }}
                  />
                  <Select
                    label={t("copy.condition")}
                    clearable
                    value={condition}
                    data={CONDITIONS.map((value) => ({ value, label: t(`conditions.${value}`) }))}
                    onChange={setCondition}
                  />
                  <TextInput
                    label={t("copy.acquiredOn")}
                    type="date"
                    value={acquiredOn}
                    onChange={(e) => setAcquiredOn(e.currentTarget.value)}
                  />
                </Stack>
              </Collapse>
            </div>
          </Stack>
        </Card>

        <Card withBorder padding="lg">
          <Stack gap="sm">
            <Title order={4}>{t("capture.lastScans")}</Title>
            {items.length === 0 && (
              <Text size="sm" c="dimmed">
                {t("capture.noScans")}
              </Text>
            )}
            {items.map((item) => (
              <ScanRow
                key={item.id}
                item={item}
                workspaceId={workspaceId}
                onUndo={() => undo.mutate(item.id)}
                undoing={undo.isPending && undo.variables === item.id}
              />
            ))}
            {undo.isError && (
              <Text size="sm" fw={500}>
                {t("capture.undoFailed")}
              </Text>
            )}
          </Stack>
        </Card>
      </SimpleGrid>
    </Stack>
  );
}

function ScanRow({
  item,
  workspaceId,
  onUndo,
  undoing,
}: {
  item: ScanItem;
  workspaceId: string;
  onUndo: () => void;
  undoing: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Group gap="xs" align="center">
      <Cover
        workspaceId={workspaceId}
        editionId={item.editionId ?? ""}
        hash={item.editionId ? item.cover : null}
        type="book"
        size="thumb"
        width={36}
      />
      <Stack gap={0} style={{ flex: "1 1 175px", minWidth: 0 }}>
        <Text size="sm" fw={500} truncate>
          {item.title ?? item.code}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {item.code}
        </Text>
      </Stack>
      <Group gap="xs">
        <ScanStatusBadge status={item.status} />
        {item.status === "added" && (
          <Button size="compact-xs" variant="default" loading={undoing} onClick={onUndo}>
            {t("capture.undo")}
          </Button>
        )}
        {(item.status === "no_data" ||
          item.status === "exists" ||
          item.status === "unreachable") && (
          <Anchor
            size="xs"
            renderRoot={(props) => (
              <Link to="/workspaces/$workspaceId/queue" params={{ workspaceId }} {...props} />
            )}
          >
            {t("capture.toQueue")}
          </Anchor>
        )}
      </Group>
    </Group>
  );
}
