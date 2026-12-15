import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { useMessages, useGT } from "gt-react";
import { CheckIcon, CopyIcon } from "lucide-react";
import { useRef } from "react";
import { useCopyToClipboard } from "../hooks/useCopyToClipboard";
import { ANCHORED_COPY_TOAST_TIMEOUT_MS, showAnchoredCopyErrorToast } from "./ui/anchoredCopyToast";
import { Button } from "./ui/button";
import { SharedTooltipTrigger } from "./ui/shared-tooltip";

export function DiffFilePathCopyButton({
  filePath,
  workspaceRoot,
}: {
  filePath: string;
  workspaceRoot: string | undefined;
}) {
  const gt = useGT();
  return (
    <DiffFileCopyButton
      value={formatFilePathForClipboard(filePath, workspaceRoot)}
      label={gt`Copy file path`}
      tooltip={gt`Copy path`}
    />
  );
}

export function DiffFileNameCopyButton({ fileName }: { fileName: string }) {
  const gt = useGT();
  const label = gt`Copy filename`;
  return <DiffFileCopyButton value={fileName} label={label} tooltip={label} />;
}

function DiffFileCopyButton({
  value,
  label,
  tooltip,
}: {
  value: string;
  label: string;
  tooltip: string;
}) {
  const gt = useGT();
  const m = useMessages();
  const ref = useRef<HTMLButtonElement>(null);
  const { copyToClipboard, isCopied } = useCopyToClipboard<void>({
    onError: (error) => showAnchoredCopyErrorToast(ref, error, m),
    timeout: ANCHORED_COPY_TOAST_TIMEOUT_MS,
  });

  return (
    <SharedTooltipTrigger
      render={
        <Button
          ref={ref}
          size="icon-micro"
          variant="ghost-muted"
          aria-label={label}
          onClick={() => copyToClipboard(value, undefined)}
        />
      }
      label={
        <>
          <p>{isCopied ? gt`Copied` : tooltip}</p>
        </>
      }
    >
      {isCopied ? <CheckIcon className="size-3 text-success" /> : <CopyIcon className="size-3" />}
    </SharedTooltipTrigger>
  );
}
