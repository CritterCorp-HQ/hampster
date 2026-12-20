/** The navigation of a workspace (sidebar, a drawer on phones): the app's screens, then management. */
import { Badge, Box, Divider, NavLink, Stack, Text, Title } from "@mantine/core";
import {
  IconBooks,
  IconChecklist,
  IconGift,
  IconScan,
  IconSettings,
  IconUsers,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import { Link, useRouterState } from "@tanstack/react-router";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";
import styles from "../app.module.css";
import { meQuery, useSinglePerson } from "../session.ts";
import { queueQuery } from "./capture/capture-api.ts";

type Section = "members" | "settings" | "capture" | "queue" | "wishes";

export function WorkspaceNav({ workspaceId, name }: { workspaceId: string; name: string }) {
  const { t } = useTranslation();
  const singlePerson = useSinglePerson();
  // Subscribes to navigation; reading `router.state` directly wouldn't re-render the links.
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const me = useQuery(meQuery);
  const role = me.data?.workspaces.find((w) => w.id === workspaceId)?.role;
  const canCapture = role === "editor" || role === "owner";
  // The counter on "Zu klären": the open entries of the whole collection.
  const queue = useQuery(queueQuery(workspaceId, canCapture));
  const queued = queue.data?.total ?? 0;
  const base = `/workspaces/${workspaceId}`;
  const mediaActive =
    pathname === base || pathname === `${base}/` || pathname.startsWith(`${base}/media/`);
  const isActive = (path: string) => pathname === `${base}/${path}`;

  const link = (
    label: string,
    icon: ReactNode,
    to: "/workspaces/$workspaceId" | `/workspaces/$workspaceId/${Section}`,
    active: boolean,
    right?: ReactNode,
  ) => (
    <NavLink
      renderRoot={(props) => (
        <Link to={to} params={{ workspaceId }} activeOptions={{ exact: true }} {...props} />
      )}
      label={label}
      leftSection={icon}
      active={active}
      rightSection={right}
      className={styles.nav}
    />
  );
  const icon = (Icon: typeof IconSettings) => <Icon size={18} stroke={1.5} />;

  return (
    <Stack gap="xs" p="xs" component="nav" aria-label={name}>
      <Title order={4} px="sm" mb={4} lineClamp={2}>
        {name}
      </Title>
      {link(t("media.title"), icon(IconBooks), "/workspaces/$workspaceId", mediaActive)}
      {link(t("wish.nav"), icon(IconGift), "/workspaces/$workspaceId/wishes", isActive("wishes"))}
      {canCapture &&
        link(
          t("capture.nav"),
          icon(IconScan),
          "/workspaces/$workspaceId/capture",
          isActive("capture"),
        )}
      {canCapture &&
        link(
          t("queue.nav"),
          icon(IconChecklist),
          "/workspaces/$workspaceId/queue",
          isActive("queue"),
          queued > 0 ? (
            <Badge
              size="sm"
              color="warning"
              leftSection={<IconChecklist size={12} />}
              aria-label={t("queue.count", { count: queued })}
            >
              {queued}
            </Badge>
          ) : undefined,
        )}
      <Divider size={2} color="ink" my="xs" />
      <Box>
        <Text size="xs" fw={600} c="dimmed" tt="uppercase" px="sm" mb={2}>
          {t("workspace.manage")}
        </Text>
        {!singlePerson &&
          link(
            t("workspace.members"),
            icon(IconUsers),
            "/workspaces/$workspaceId/members",
            isActive("members"),
          )}
        {link(
          t("workspace.settings"),
          icon(IconSettings),
          "/workspaces/$workspaceId/settings",
          isActive("settings"),
        )}
      </Box>
    </Stack>
  );
}
