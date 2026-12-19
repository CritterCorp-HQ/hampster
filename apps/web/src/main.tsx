import "@mantine/core/styles.css";
import "@mantine/notifications/styles.css";
import "@crittercorp/brand/fonts.css";
import "@crittercorp/brand/styles.css";
import { cssVariablesResolver, themeFor } from "@crittercorp/brand";
import { MantineProvider } from "@mantine/core";
import { Notifications } from "@mantine/notifications";
import { QueryClientProvider } from "@tanstack/react-query";
import { RouterProvider } from "@tanstack/react-router";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./i18n/index.ts";
import { queryClient } from "./query-client.ts";
import { router } from "./router.tsx";

const theme = themeFor("hampster");

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");

createRoot(root).render(
  <StrictMode>
    <MantineProvider
      theme={theme}
      cssVariablesResolver={cssVariablesResolver}
      forceColorScheme="light"
    >
      <Notifications position="bottom-center" />
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </MantineProvider>
  </StrictMode>,
);
