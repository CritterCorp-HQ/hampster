import {
  Anchor,
  AppShell,
  Box,
  Burger,
  Drawer,
  Group,
  Image,
  Indicator,
  Menu,
  Title,
} from "@mantine/core";
import { useDisclosure } from "@mantine/hooks";
import {
  IconBuildingCommunity,
  IconCheck,
  IconChevronRight,
  IconLayoutList,
  IconLogout,
  IconPlus,
  IconSettings,
  IconShieldLock,
  IconUser,
  IconUsers,
} from "@tabler/icons-react";
import { useQuery } from "@tanstack/react-query";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Link,
  Outlet,
  redirect,
  useNavigate,
  useParams,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import styles from "./app.module.css";
import login from "./assets/illustrations/login.png";
import notFound from "./assets/illustrations/not-found.png";
import { LanguageMenu, LanguageSubMenu } from "./language-menu.tsx";
import { queryClient } from "./query-client.ts";
import { AccountPage } from "./routes/account.tsx";
import { LoginPage, SetupPage } from "./routes/auth.tsx";
import { CapturePage } from "./routes/capture/capture-page.tsx";
import { QueuePage } from "./routes/capture/queue-page.tsx";
import { AddMediaPage } from "./routes/catalog/add-media.tsx";
import { parseMediaSearch, parseWishSearch } from "./routes/catalog/catalog-api.ts";
import { EditionPage } from "./routes/catalog/edition-page.tsx";
import { MediaListPage } from "./routes/catalog/media-list.tsx";
import { WishlistPage } from "./routes/catalog/wishlist-page.tsx";
import { InvitePage } from "./routes/invite.tsx";
import { MembersPage } from "./routes/members.tsx";
import { SystemPage } from "./routes/system.tsx";
import { fetchSystem, systemQueryKey, updateAvailable } from "./routes/system-query.ts";
import { UsersPage } from "./routes/users.tsx";
import { WorkspaceNav } from "./routes/workspace-nav.tsx";
import { WorkspaceLayout, WorkspaceSettingsPage, WorkspacesPage } from "./routes/workspaces.tsx";
import { Scene } from "./scene.tsx";
import { meQuery, safeRedirect, setupQuery, signOut } from "./session.ts";

const LAST_WORKSPACE_KEY = "app.lastWorkspace";

/** Whether an update is available (the updater checks hourly); only the owner may ask. */
function useUpdateAvailable(enabled: boolean) {
  const system = useQuery({
    queryKey: systemQueryKey,
    queryFn: fetchSystem,
    retry: false,
    enabled,
    staleTime: 5 * 60_000,
    refetchInterval: 30 * 60_000,
  });
  return updateAvailable(system.data);
}

function readLastWorkspace(): string | null {
  try {
    return localStorage.getItem(LAST_WORKSPACE_KEY);
  } catch {
    return null;
  }
}
function rememberWorkspace(id: string) {
  try {
    localStorage.setItem(LAST_WORKSPACE_KEY, id);
  } catch {
    // Not essential: the workspace list is always one click away.
  }
}

const rootRoute = createRootRoute({ notFoundComponent: MissingPage, component: () => <Outlet /> });

function MissingPage() {
  const { t } = useTranslation();
  return (
    <Scene art={notFound}>
      <Title>{t("common.missing")}</Title>
      <Anchor component={Link} to="/">
        {t("common.appName")}
      </Anchor>
    </Scene>
  );
}

function AppTitle() {
  const { t } = useTranslation();
  return (
    <Group gap="xs" wrap="nowrap">
      <Image src="/logo.png" alt="" w={32} h={32} />
      <Title order={4}>{t("common.appName")}</Title>
    </Group>
  );
}

// --- Public pages (no session): first-run setup, login, invitations ---------------

function PublicLayout() {
  const { t } = useTranslation();
  return (
    <Box mih="100vh">
      <Group className={styles.header} justify="space-between" p="sm">
        <Group>
          <Image src="/logo.png" alt="" w={42} h={42} />
          <Title order={4}>{t("common.appName")}</Title>
        </Group>
        <LanguageMenu />
      </Group>
      <Scene art={login}>
        <Outlet />
      </Scene>
    </Box>
  );
}

const publicRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "public",
  component: PublicLayout,
});

const setupRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/setup",
  beforeLoad: async () => {
    if (!(await queryClient.fetchQuery(setupQuery)).needed) throw redirect({ to: "/login" });
  },
  component: SetupPage,
});

const loginRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/login",
  validateSearch: (search: Record<string, unknown>): { redirect?: string } => {
    const target = safeRedirect(search.redirect);
    return target ? { redirect: target } : {};
  },
  beforeLoad: async () => {
    if ((await queryClient.fetchQuery(setupQuery)).needed) throw redirect({ to: "/setup" });
    if (await queryClient.fetchQuery(meQuery)) throw redirect({ to: "/" });
  },
  component: function Login() {
    const { redirect } = loginRoute.useSearch();
    return <LoginPage redirect={redirect} />;
  },
});

const inviteRoute = createRoute({
  getParentRoute: () => publicRoute,
  path: "/invite/$token",
  component: InvitePage,
});

// --- Authenticated app --------------------------------------------------------

function AppLayout() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const me = useQuery(meQuery);
  const { workspaceId } = useParams({ strict: false }) as { workspaceId?: string };
  const user = me.data?.user;
  const workspaces = me.data?.workspaces ?? [];
  const isOwner = user?.instanceRole === "owner";
  const singlePerson = me.data?.singlePerson ?? false;
  const available = useUpdateAvailable(isOwner);
  const currentWorkspace = workspaces.find((b) => b.id === workspaceId);
  // Phones: the navigation is a drawer behind the burger and closes with every navigation.
  const [navOpened, nav] = useDisclosure(false);
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  // biome-ignore lint/correctness/useExhaustiveDependencies: closes on navigation only
  useEffect(() => nav.close(), [pathname]);

  return (
    <AppShell header={{ height: 56 }} padding="md">
      <AppShell.Header className={styles.header}>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="sm" wrap="nowrap">
            {currentWorkspace && (
              <Burger
                opened={navOpened}
                onClick={nav.toggle}
                hiddenFrom="sm"
                size="sm"
                aria-label={t("shell.navigation")}
              />
            )}
            <Anchor component={Link} to="/" underline="never" c="inherit">
              <AppTitle />
            </Anchor>
          </Group>
          <Group gap="sm" wrap="nowrap">
            {user && (
              <Menu position="bottom-end" withinPortal>
                <Menu.Target>
                  <Anchor
                    component="button"
                    type="button"
                    c="dimmed"
                    aria-label={
                      available ? `${user.name} – ${t("system.updates.indicator")}` : user.name
                    }
                  >
                    <Indicator color="success" size={8} offset={2} disabled={!available}>
                      <IconUser size={20} stroke={1.5} style={{ display: "block" }} />
                    </Indicator>
                  </Anchor>
                </Menu.Target>
                <Menu.Dropdown>
                  <Menu.Label>{t("shell.loggedInAs", { name: user.name })}</Menu.Label>
                  {!singlePerson && (
                    <Menu.Sub>
                      <Menu.Sub.Target>
                        <Menu.Sub.Item
                          leftSection={<IconBuildingCommunity size={14} />}
                          rightSection={<IconChevronRight size={14} />}
                        >
                          {t("shell.workspace")}
                        </Menu.Sub.Item>
                      </Menu.Sub.Target>
                      <Menu.Sub.Dropdown>
                        {workspaces.map((b) => (
                          <Menu.Item
                            key={b.id}
                            rightSection={b.id === workspaceId ? <IconCheck size={14} /> : null}
                            onClick={() =>
                              navigate({
                                to: "/workspaces/$workspaceId",
                                params: { workspaceId: b.id },
                              })
                            }
                          >
                            {b.name}
                          </Menu.Item>
                        ))}
                        {workspaces.length > 0 && <Menu.Divider />}
                        <Menu.Item
                          leftSection={<IconPlus size={14} />}
                          onClick={() => navigate({ to: "/workspaces" })}
                        >
                          {t("shell.newWorkspace")}
                        </Menu.Item>
                      </Menu.Sub.Dropdown>
                    </Menu.Sub>
                  )}
                  <LanguageSubMenu />
                  <Menu.Divider />
                  {!singlePerson && (
                    <Menu.Item
                      component={Link}
                      to="/workspaces"
                      leftSection={<IconLayoutList size={14} />}
                    >
                      {t("shell.allWorkspaces")}
                    </Menu.Item>
                  )}
                  <Menu.Item
                    component={Link}
                    to="/account"
                    leftSection={<IconShieldLock size={14} />}
                  >
                    {t("shell.account")}
                  </Menu.Item>
                  {isOwner && !singlePerson && (
                    <Menu.Item
                      component={Link}
                      to="/admin/users"
                      leftSection={<IconUsers size={14} />}
                    >
                      {t("nav.users")}
                    </Menu.Item>
                  )}
                  {isOwner && (
                    <Menu.Item
                      component={Link}
                      to="/admin/system"
                      leftSection={<IconSettings size={14} />}
                      rightSection={
                        available ? (
                          <Box w={8} h={8} bg="teal" style={{ borderRadius: "50%" }} />
                        ) : null
                      }
                    >
                      {t("nav.system")}
                    </Menu.Item>
                  )}
                  <Menu.Item
                    leftSection={<IconLogout size={14} />}
                    onClick={async () => {
                      await signOut();
                      await navigate({ to: "/login" });
                    }}
                  >
                    {t("shell.logout")}
                  </Menu.Item>
                </Menu.Dropdown>
              </Menu>
            )}
          </Group>
        </Group>
      </AppShell.Header>
      {currentWorkspace && (
        // Phones only; on wider screens the navigation is part of the page (see WorkspaceLayout).
        <Drawer
          opened={navOpened}
          onClose={nav.close}
          hiddenFrom="sm"
          size={300}
          padding={0}
          withCloseButton={false}
          title={null}
        >
          <WorkspaceNav workspaceId={currentWorkspace.id} name={currentWorkspace.name} />
        </Drawer>
      )}
      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}

/** Route guard: first-run setup pending → /setup; nobody logged in → /login. */
const appRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: "app",
  beforeLoad: async ({ location }) => {
    if ((await queryClient.fetchQuery(setupQuery)).needed) throw redirect({ to: "/setup" });
    const me = await queryClient.fetchQuery(meQuery);
    if (!me) throw redirect({ to: "/login", search: { redirect: location.href } });
    return { me };
  },
  component: AppLayout,
});

/**
 * `/` goes to the last used workspace, or the workspace list. In single-person mode the account's
 * only workspace always exists (the server creates it with the first `/me`).
 */
const indexRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/",
  beforeLoad: ({ context: { me } }) => {
    const last = me.workspaces.find((b) => b.id === readLastWorkspace()) ?? me.workspaces[0];
    if (last) throw redirect({ to: "/workspaces/$workspaceId", params: { workspaceId: last.id } });
    if (me.singlePerson) throw new Error("single-person mode: the account has no workspace");
    throw redirect({ to: "/workspaces" });
  },
});

/** Single-person mode: screens about sharing and choosing workspaces lead to the workspace. */
const notInSinglePerson = ({ context: { me } }: { context: { me: { singlePerson: boolean } } }) => {
  if (me.singlePerson) throw redirect({ to: "/" });
};

const workspacesRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/workspaces",
  beforeLoad: notInSinglePerson,
  component: WorkspacesPage,
});

const workspaceRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/workspaces/$workspaceId",
  // Fresh membership data, so a workspace that was just created, left or deleted is handled.
  beforeLoad: async ({ params }) => {
    const me = await queryClient.fetchQuery(meQuery);
    if (!me?.workspaces.some((b) => b.id === params.workspaceId))
      throw redirect({ to: "/workspaces" });
    rememberWorkspace(params.workspaceId);
  },
  component: WorkspaceLayout,
});
/** The start page of a collection is its media list (HAM-1). */
const workspaceOverviewRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/",
  validateSearch: parseMediaSearch,
  component: MediaListPage,
});
const workspaceSettingsRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/settings",
  component: WorkspaceSettingsPage,
});
const membersRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/members",
  beforeLoad: notInSinglePerson,
  component: MembersPage,
});

// The app's own screens go here, as children of `workspaceRoute`.
const addMediaRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/media/new",
  // `scan`: the queue entry this medium is added for (HAM-3); `mode`: start as a wish (HAM-6).
  validateSearch: (search: Record<string, unknown>): { scan?: string; mode?: "wish" } => ({
    ...(typeof search.scan === "string" && { scan: search.scan }),
    ...(search.mode === "wish" && { mode: "wish" as const }),
  }),
  component: AddMediaPage,
});
const wishlistRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/wishes",
  validateSearch: parseWishSearch,
  component: WishlistPage,
});
const captureRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/capture",
  component: CapturePage,
});
const queueRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/queue",
  component: QueuePage,
});
const editionRoute = createRoute({
  getParentRoute: () => workspaceRoute,
  path: "/media/$editionId",
  component: EditionPage,
});

const accountSettingsRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/account",
  component: AccountPage,
});

const systemRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/system",
  // Only the instance owner sees (and may use) the system page; the API enforces it as well.
  beforeLoad: ({ context: { me } }) => {
    if (me.user.instanceRole !== "owner") throw redirect({ to: "/" });
  },
  component: SystemPage,
});

const usersRoute = createRoute({
  getParentRoute: () => appRoute,
  path: "/admin/users",
  // Instance owner only; the API enforces it as well. Single-person mode has no other users.
  beforeLoad: ({ context: { me } }) => {
    if (me.user.instanceRole !== "owner" || me.singlePerson) throw redirect({ to: "/" });
  },
  component: UsersPage,
});

export const router = createRouter({
  routeTree: rootRoute.addChildren([
    publicRoute.addChildren([setupRoute, loginRoute, inviteRoute]),
    appRoute.addChildren([
      indexRoute,
      workspacesRoute,
      workspaceRoute.addChildren([
        workspaceOverviewRoute,
        addMediaRoute,
        wishlistRoute,
        captureRoute,
        queueRoute,
        editionRoute,
        membersRoute,
        workspaceSettingsRoute,
      ]),
      accountSettingsRoute,
      systemRoute,
      usersRoute,
    ]),
  ]),
});

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}
