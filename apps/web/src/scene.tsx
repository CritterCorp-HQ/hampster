import { Box, Image } from "@mantine/core";
import type { ReactNode } from "react";
import styles from "./app.module.css";

export function Scene({
  art,
  children,
  compact = false,
}: {
  art: string;
  children: ReactNode;
  compact?: boolean;
}) {
  return (
    <Box className={styles.scene} data-compact={compact || undefined}>
      <Box className={styles.copy}>{children}</Box>
      <Box className={styles.art}>
        <Image src={art} alt="" fit="contain" h="100%" />
      </Box>
    </Box>
  );
}
