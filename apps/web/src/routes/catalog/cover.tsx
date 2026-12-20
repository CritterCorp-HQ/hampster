import type { MediaType } from "@hampster/core";
import { Box, Center, Image } from "@mantine/core";
import { IconBook, IconBox, IconDisc, IconMovie } from "@tabler/icons-react";
import { coverUrl } from "./catalog-api.ts";

const TYPE_ICONS = { book: IconBook, film: IconMovie, music: IconDisc, other: IconBox };

export function typeIcon(type: string) {
  return TYPE_ICONS[type as MediaType] ?? IconBox;
}

/**
 * An edition's cover, or a placeholder with the type's icon. `width` is the box; the image keeps
 * its proportions inside it (covers of records are square, of books and films upright).
 */
export function Cover({
  workspaceId,
  editionId,
  hash,
  type,
  size,
  width,
  ratio = 2 / 3,
}: {
  workspaceId: string;
  editionId: string;
  hash: string | null;
  type: string;
  size: "full" | "thumb";
  width: number | string;
  ratio?: number;
}) {
  const Icon = typeIcon(type);
  const src = hash ? coverUrl(workspaceId, editionId, hash, size) : "";
  return (
    <Box
      w={width}
      style={{
        aspectRatio: ratio,
        flexShrink: 0,
        borderRadius: "var(--mantine-radius-sm)",
        overflow: "hidden",
        border: "var(--cc-rule)",
        position: "relative",
        background: "var(--cc-paper)",
      }}
    >
      {hash ? (
        <>
          {/* Fills what the image leaves free with the cover's own colours. */}
          <Image
            src={src}
            alt=""
            aria-hidden
            h="100%"
            w="100%"
            fit="cover"
            loading="lazy"
            style={{
              position: "absolute",
              inset: 0,
              filter: "blur(16px) saturate(1.2)",
              transform: "scale(1.3)",
            }}
          />
          <Image
            src={src}
            alt=""
            h="100%"
            w="100%"
            fit="contain"
            loading="lazy"
            style={{ position: "relative" }}
          />
        </>
      ) : (
        <Center h="100%" c="dimmed">
          <Icon size={size === "thumb" ? 18 : 48} stroke={1.25} />
        </Center>
      )}
    </Box>
  );
}
