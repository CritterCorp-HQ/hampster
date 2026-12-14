/** "EAN / ISBN" at the top of "Medium hinzufügen": looks the code up and reports what it found. */
import { normalizeBarcode } from "@hampster/core";
import { Alert, Button, Group, Loader, Stack, Text, TextInput } from "@mantine/core";
import { IconAlertTriangle, IconInfoCircle, IconSearch } from "@tabler/icons-react";
import { type FormEvent, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { type LookupResponse, lookupIsbn } from "./catalog-api.ts";

export type LookupOutcome = Extract<LookupResponse, { status: "found" | "not_found" }>["outcomes"];

export function LookupField({
  workspaceId,
  onResult,
}: {
  workspaceId: string;
  onResult: (result: LookupResponse) => void;
}) {
  const { t } = useTranslation();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const abort = useRef<AbortController | null>(null);

  const search = async (event: FormEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!normalizeBarcode(code)) return setError(t("edition.invalidBarcode"));
    setError(null);
    setLoading(true);
    const controller = new AbortController();
    abort.current = controller;
    try {
      onResult(await lookupIsbn(workspaceId, code, controller.signal));
    } catch {
      if (!controller.signal.aborted) setError(t("lookup.failed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Stack gap="xs">
      <Group align="flex-end" gap="sm" wrap="nowrap">
        <TextInput
          style={{ flex: 1 }}
          label={t("edition.barcode")}
          description={t("lookup.hint")}
          inputMode="numeric"
          autoFocus
          value={code}
          error={error}
          disabled={loading}
          rightSection={loading ? <Loader size="xs" /> : undefined}
          onChange={(e) => setCode(e.currentTarget.value)}
          onKeyDown={(e) => {
            // Enter looks up; it must not submit the form below.
            if (e.key === "Enter") void search(e as unknown as FormEvent);
          }}
        />
        <Button
          leftSection={<IconSearch size={16} />}
          loading={loading}
          disabled={!code.trim()}
          onClick={search}
        >
          {t("lookup.search")}
        </Button>
      </Group>
      {loading && (
        <Group gap="xs">
          <Text size="sm" c="dimmed">
            {t("lookup.loading")}
          </Text>
          <Button
            variant="subtle"
            size="compact-sm"
            onClick={() => {
              abort.current?.abort();
              setLoading(false);
            }}
          >
            {t("lookup.skip")}
          </Button>
        </Group>
      )}
    </Stack>
  );
}

/** The line under the lookup: where the data came from, what failed, or that nothing was found. */
export function LookupNotice({
  found,
  outcomes,
  unsupported,
}: {
  found: boolean;
  outcomes: LookupOutcome;
  unsupported: boolean;
}) {
  const { t } = useTranslation();
  const used = outcomes.filter((o) => o.status === "ok").map((o) => t(`sources.${o.id}`));
  const failed = outcomes.filter((o) => o.status === "error");
  return (
    <Stack gap="xs">
      {found ? (
        <Alert color="teal" icon={<IconInfoCircle size={16} />} py="xs">
          {t("lookup.found", { sources: used.join(", ") })}
        </Alert>
      ) : (
        <Alert color="gray" icon={<IconInfoCircle size={16} />} py="xs">
          {unsupported ? t("lookup.noSource") : t("lookup.notFound")}
        </Alert>
      )}
      {failed.map((outcome) => (
        <Alert key={outcome.id} color="yellow" icon={<IconAlertTriangle size={16} />} py="xs">
          {t("lookup.unreachable", { source: t(`sources.${outcome.id}`) })}
        </Alert>
      ))}
    </Stack>
  );
}
