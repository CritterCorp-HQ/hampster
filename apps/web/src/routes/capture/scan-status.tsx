import type { ScanStatus } from "@hampster/core";
import { Badge } from "@mantine/core";
import { IconInfoCircle } from "@tabler/icons-react";
import { useTranslation } from "react-i18next";

const COLORS: Record<string, string> = {
  waiting: "info",
  processing: "info",
  added: "success",
  no_data: "warning",
  exists: "warning",
  unreachable: "warning",
  ambiguous: "warning",
  resolved: "success",
  discarded: "info",
  undone: "info",
};

export function ScanStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return (
    <Badge leftSection={<IconInfoCircle size={12} />} color={COLORS[status] ?? "info"} size="sm">
      {t(`capture.status.${status as ScanStatus}`)}
    </Badge>
  );
}
