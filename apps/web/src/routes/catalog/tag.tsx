import { Badge } from "@mantine/core";
import type { ReactNode } from "react";

// TODO(styleguide): Remove the transparent background when Badge respects variant="outline".
export function Tag({ children, size = "sm" }: { children: ReactNode; size?: "xs" | "sm" }) {
  return (
    <Badge variant="outline" size={size} styles={{ root: { background: "transparent" } }}>
      {children}
    </Badge>
  );
}
