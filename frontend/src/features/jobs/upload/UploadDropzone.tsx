import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowUp } from "lucide-react";

import { formatBytes } from "@/lib/format";
import { cn } from "@/lib/utils";

import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_BYTES } from "./uploadConstants";

export interface UploadDropzoneProps {
  onFiles: (files: File[]) => void;
  disabled?: boolean;
}

/** 虛線卡的拖放區（LAYOUT §5.4）。可拖放、可點擊，支援多檔。 */
export function UploadDropzone({ onFiles, disabled = false }: UploadDropzoneProps) {
  const { t } = useTranslation();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  function handleFiles(list: FileList | null) {
    if (!list || list.length === 0) return;
    onFiles(Array.from(list));
  }

  return (
    <div
      data-testid="upload-dropzone"
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      aria-label={t("upload.dropzone")}
      onClick={() => {
        if (!disabled) inputRef.current?.click();
      }}
      onKeyDown={(e) => {
        if (disabled) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          inputRef.current?.click();
        }
      }}
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDragging(false);
        handleFiles(e.dataTransfer?.files ?? null);
      }}
      className={cn(
        "rounded-md border border-dashed border-border-button bg-bg-accent",
        "px-5 py-10 text-center transition-colors outline-none cursor-pointer",
        "hover:border-border-default focus-visible:ring-1 focus-visible:ring-accent-primary",
        dragging && "border-accent-primary",
        disabled && "opacity-50 pointer-events-none",
      )}
    >
      <span
        className={cn(
          "mx-auto mb-3 flex size-11 items-center justify-center rounded-full",
          "border-0.5 border-border-button bg-bg-base text-accent-primary",
        )}
        aria-hidden
      >
        <ArrowUp className="size-5" />
      </span>
      <p className="text-sm text-text-primary">{t("upload.dropzone")}</p>
      <p className="mt-1.5 text-xs text-text-secondary">{t("upload.dropzoneFormats")}</p>
      <p className="mt-0.5 text-xs text-text-secondary">
        {t("upload.dropzoneMaxSize", { size: formatBytes(MAX_UPLOAD_BYTES) })}
      </p>

      <input
        ref={inputRef}
        type="file"
        multiple
        accept={ACCEPT_ATTRIBUTE}
        className="hidden"
        data-testid="upload-file-input"
        onChange={(e) => {
          handleFiles(e.target.files);
          // 同一個檔案連選兩次也要觸發 change
          e.target.value = "";
        }}
      />
    </div>
  );
}
