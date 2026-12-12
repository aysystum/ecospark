/**
 * Message attachments — the one place the composer, the upload path and the
 * bubbles agree on what an attachment is. Client-safe: no server imports, so
 * the composer can validate before a byte leaves the browser and the bubbles
 * can render what the server stored.
 *
 * Caps are the product's: images 8 MB (re-encoded down to a JPEG), short
 * videos 20 MB, documents 10 MB. The database rejects anything above 25 MB
 * as a second line of defence.
 */

export type AttachmentType = "image" | "video" | "file" | "gif";

const ATTACHMENT_TYPES = ["image", "video", "file", "gif"] as const;

/** The RPCs and the realtime payload return text; keep only known types. */
export function asAttachmentType(raw: string | null | undefined): AttachmentType | null {
  return raw && (ATTACHMENT_TYPES as readonly string[]).includes(raw) ? (raw as AttachmentType) : null;
}

export const ATTACHMENT_LIMITS = {
  image: 8 * 1024 * 1024,
  video: 20 * 1024 * 1024,
  file: 10 * 1024 * 1024,
  /** Stickers come from the curated catalog; the cap only guards a stray upload. */
  gif: 8 * 1024 * 1024,
} as const;

/** The `accept` string for the paperclip's file input. */
export const ATTACHMENT_ACCEPT = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "application/pdf",
  "text/plain",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
].join(",");

const MIME_KINDS: Record<string, AttachmentType> = {
  "image/jpeg": "image",
  "image/png": "image",
  "image/webp": "image",
  "video/mp4": "video",
  "video/webm": "video",
  "video/quicktime": "video",
  "application/pdf": "file",
  "text/plain": "file",
  "application/msword": "file",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "file",
};

const EXT_KINDS: Record<string, AttachmentType> = {
  jpg: "image",
  jpeg: "image",
  png: "image",
  webp: "image",
  mp4: "video",
  webm: "video",
  mov: "video",
  pdf: "file",
  txt: "file",
  doc: "file",
  docx: "file",
};

/** null = not something the composer accepts. */
export function classifyAttachment(file: File): AttachmentType | null {
  const byMime = MIME_KINDS[file.type.toLowerCase()];
  if (byMime) return byMime;
  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  return EXT_KINDS[ext] ?? null;
}

/** "8 MB" / "512 KB" / "1.4 MB" for the preview strip and download rows. */
export function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || bytes < 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return `${mb >= 10 ? Math.round(mb) : Math.round(mb * 10) / 10} MB`;
}

/** The cap sentence for a rejected file, in the same voice as the rest. */
export function tooLargeMessage(kind: AttachmentType): string {
  const mb = Math.round(ATTACHMENT_LIMITS[kind] / (1024 * 1024));
  return `That ${kind === "video" ? "video" : kind === "image" ? "photo" : "file"} is over ${mb} MB. Pick a smaller one.`;
}

/** Short noun for rail previews and reply strips: "Photo", "GIF", … */
export function attachmentNoun(type: AttachmentType | null | undefined): string {
  switch (type) {
    case "image":
      return "Photo";
    case "video":
      return "Video";
    case "gif":
      return "GIF";
    case "file":
      return "File";
    default:
      return "";
  }
}

/**
 * One line for a reply preview or a rail: the words when there are words,
 * the attachment's noun when there aren't.
 */
export function previewText(body: string | null | undefined, type: AttachmentType | null | undefined, deleted: boolean): string {
  if (deleted) return "Message deleted";
  if (body != null && body.trim().length > 0) return body;
  const noun = attachmentNoun(type);
  return noun || "Message";
}
