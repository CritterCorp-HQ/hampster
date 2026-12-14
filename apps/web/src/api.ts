import type { Api } from "@hampster/server/api";
import { hc } from "hono/client";

export const api = hc<Api>("/api");
