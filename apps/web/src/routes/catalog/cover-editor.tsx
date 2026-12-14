/** Choosing a cover: before an edition exists (a file to upload with it) and on the detail page. */
import { Button, FileButton, Group, Image, Stack, Text } from "@mantine/core";
import { IconPhotoUp, IconTrash } from "@tabler/icons-react";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { ApiError, COVER_TYPES, MAX_COVER_BYTES, useCatalogMutations } from "./catalog-api.ts";
import { Cover } from "./cover.tsx";

const COVER_WIDTH = 160;

/** The message for a file that can't be a cover, or null if it can. */
function useCoverCheck() {
  const { t } = useTranslation();
  return (file: File) => {
    if (!COVER_TYPES.includes(file.type)) return t("edition.coverUnsupported");
    if (file.size > MAX_COVER_BYTES) return t("edition.coverTooLarge");
    return null;
  };
}

/** For a new edition: keeps the chosen file and shows it; the page uploads it after saving. */
export function CoverPicker({
  file,
  onChange,
  type,
}: {
  file: File | null;
  onChange: (file: File | null) => void;
  type: string;
}) {
  const { t } = useTranslation();
  const check = useCoverCheck();
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);

  useEffect(() => {
    if (!file) return setPreview(null);
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  return (
    <Stack gap="xs" w={COVER_WIDTH}>
      {preview ? (
        <Image src={preview} alt="" w={COVER_WIDTH} radius="sm" />
      ) : (
        <Cover
          workspaceId=""
          editionId=""
          hash={null}
          type={type}
          size="full"
          width={COVER_WIDTH}
        />
      )}
      <FileButton
        accept={COVER_TYPES.join(",")}
        onChange={(chosen) => {
          if (!chosen) return;
          const problem = check(chosen);
          setError(problem);
          if (!problem) onChange(chosen);
        }}
      >
        {(props) => (
          <Button {...props} variant="default" size="xs" leftSection={<IconPhotoUp size={14} />}>
            {file ? t("edition.replaceCover") : t("edition.chooseCover")}
          </Button>
        )}
      </FileButton>
      {file && (
        <Button
          variant="subtle"
          color="red"
          size="xs"
          leftSection={<IconTrash size={14} />}
          onClick={() => onChange(null)}
        >
          {t("edition.removeCover")}
        </Button>
      )}
      <Text size="xs" c={error ? "red" : "dimmed"}>
        {error ?? t("edition.coverHint")}
      </Text>
    </Stack>
  );
}

/** For an existing edition: uploads or removes right away. */
export function CoverEditor({
  workspaceId,
  editionId,
  hash,
  type,
  canEdit,
}: {
  workspaceId: string;
  editionId: string;
  hash: string | null;
  type: string;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const check = useCoverCheck();
  const { setCover, removeCover } = useCatalogMutations(workspaceId);
  const [error, setError] = useState<string | null>(null);

  const upload = async (file: File) => {
    const problem = check(file);
    setError(problem);
    if (problem) return;
    try {
      await setCover.mutateAsync({ editionId, file });
    } catch (e) {
      setError(
        e instanceof ApiError && e.code === "unsupported_image"
          ? t("edition.coverUnsupported")
          : e instanceof ApiError && e.code === "too_large"
            ? t("edition.coverTooLarge")
            : t("edition.saveFailed"),
      );
    }
  };

  return (
    <Stack gap="xs" w={{ base: "100%", xs: 220 }}>
      <Cover
        workspaceId={workspaceId}
        editionId={editionId}
        hash={hash}
        type={type}
        size="full"
        width="100%"
      />
      {canEdit && (
        <Group gap="xs">
          <FileButton accept={COVER_TYPES.join(",")} onChange={(file) => file && upload(file)}>
            {(props) => (
              <Button
                {...props}
                variant="default"
                size="xs"
                loading={setCover.isPending}
                leftSection={<IconPhotoUp size={14} />}
              >
                {hash ? t("edition.replaceCover") : t("edition.chooseCover")}
              </Button>
            )}
          </FileButton>
          {hash && (
            <Button
              variant="subtle"
              color="red"
              size="xs"
              loading={removeCover.isPending}
              leftSection={<IconTrash size={14} />}
              onClick={() => removeCover.mutate(editionId)}
            >
              {t("edition.removeCover")}
            </Button>
          )}
        </Group>
      )}
      {error && (
        <Text size="xs" c="red">
          {error}
        </Text>
      )}
    </Stack>
  );
}
