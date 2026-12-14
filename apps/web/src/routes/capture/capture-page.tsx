/** "Erfassen": codes in, one after the other, without a click per item (HAM-3). */
import { CONDITIONS, normalizeBarcode } from "@hampster/core";
import {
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
import { IconAlertTriangle, IconChevronDown, IconChevronRight } from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Cover } from "../catalog/cover.tsx";
import { useCurrentWorkspace, useWorkspaceId } from "../workspaces.tsx";
import { type ScanItem, scansQuery, useCaptureMutations } from "./capture-api.ts";
import { ScanStatusBadge } from "./scan-status.tsx";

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
  const input = useRef<HTMLInputElement>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const normalized = normalizeBarcode(code);
    if (!normalized) return setError(true);
    setError(false);
    // The field is free for the next code at once; the scan itself is processed in the background.
    setCode("");
    scan.mutate({ code: normalized, condition, acquiredOn: acquiredOn || null });
    input.current?.focus();
  };

  if (workspace?.role === "viewer") return null;
  const items = scans.data?.items ?? [];
  return (
    <Stack gap="lg">
      <Title order={2}>{t("capture.title")}</Title>
      {scans.data?.allSourcesDisabled && (
        <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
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
            <form onSubmit={submit}>
              <TextInput
                ref={input}
                label={t("capture.code")}
                description={t("capture.codeHint")}
                inputMode="numeric"
                autoFocus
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
                  {(condition || acquiredOn) && (
                    <Badge size="xs" variant="light">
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
              <Text size="sm" c="red">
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
    <Group wrap="nowrap" gap="sm" align="center">
      <Cover
        workspaceId={workspaceId}
        editionId={item.editionId ?? ""}
        hash={item.editionId ? item.cover : null}
        type="book"
        size="thumb"
        width={36}
      />
      <Stack gap={0} style={{ flex: 1, minWidth: 0 }}>
        <Text size="sm" fw={500} truncate>
          {item.title ?? item.code}
        </Text>
        <Text size="xs" c="dimmed" truncate>
          {item.code}
        </Text>
      </Stack>
      <ScanStatusBadge status={item.status} />
      {item.status === "added" && (
        <Button size="compact-xs" variant="default" loading={undoing} onClick={onUndo}>
          {t("capture.undo")}
        </Button>
      )}
      {(item.status === "no_data" || item.status === "exists" || item.status === "unreachable") && (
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
  );
}
