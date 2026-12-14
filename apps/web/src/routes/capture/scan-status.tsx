import type { ScanStatus } from "@hampster/core";
import { Badge } from "@mantine/core";
import { useTranslation } from "react-i18next";

const COLORS: Record<string, string> = {
  waiting: "gray",
  processing: "gray",
  added: "green",
  no_data: "yellow",
  exists: "yellow",
  unreachable: "yellow",
  ambiguous: "yellow",
  resolved: "green",
  discarded: "gray",
  undone: "gray",
};

export function ScanStatusBadge({ status }: { status: string }) {
  const { t } = useTranslation();
  return (
    <Badge variant="light" color={COLORS[status] ?? "gray"} size="sm">
      {t(`capture.status.${status as ScanStatus}`)}
    </Badge>
  );
}
