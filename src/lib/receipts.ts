import { supabase } from "./supabase";

const RECEIPT_BUCKET = "receipts";
const MAX_DIMENSION = 1280;
const JPEG_QUALITY = 0.78;
const MAX_RAW_FILE_BYTES = 12 * 1024 * 1024; // 12 MB safety ceiling before compression

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("Could not read receipt image."));
    img.src = src;
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("Could not read receipt file."));
    reader.readAsDataURL(file);
  });
}

export async function compressReceiptImage(file: File): Promise<{ blob: Blob; dataUrl: string }> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please choose an image file (photo or screenshot).");
  }
  if (file.size > MAX_RAW_FILE_BYTES) {
    throw new Error("Image is too large (max 12 MB).");
  }

  const rawDataUrl = await fileToDataUrl(file);
  const img = await loadImage(rawDataUrl);
  const maxSide = Math.max(img.naturalWidth || 1, img.naturalHeight || 1);
  const scale = Math.min(1, MAX_DIMENSION / maxSide);
  const width = Math.max(1, Math.round((img.naturalWidth || 1) * scale));
  const height = Math.max(1, Math.round((img.naturalHeight || 1) * scale));

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Could not process image.");
  }
  ctx.fillStyle = "#FFFFFF";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error("Could not compress receipt image."));
      },
      "image/jpeg",
      JPEG_QUALITY,
    );
  });

  const compressedDataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
  return { blob, dataUrl: compressedDataUrl };
}

export async function uploadReceiptImage(
  householdId: string,
  file: File,
  isDemoMode: boolean,
): Promise<string> {
  const { blob, dataUrl } = await compressReceiptImage(file);
  if (isDemoMode || !supabase) {
    return dataUrl;
  }

  const randomPart =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  const storagePath = `${householdId}/${randomPart}.jpg`;

  const { error } = await supabase.storage.from(RECEIPT_BUCKET).upload(storagePath, blob, {
    contentType: "image/jpeg",
    upsert: false,
  });

  if (error) {
    if (error.message.toLowerCase().includes("bucket") || error.message.toLowerCase().includes("not found")) {
      throw new Error(
        "Receipt storage is not set up yet in Supabase. Run the receipts SQL migration first.",
      );
    }
    throw new Error(`Could not upload receipt: ${error.message}`);
  }

  return storagePath;
}

export async function resolveReceiptSignedUrl(receiptPath: string): Promise<string> {
  if (receiptPath.startsWith("data:image/") || /^https?:\/\//i.test(receiptPath)) {
    return receiptPath;
  }
  if (!supabase) {
    throw new Error("Cannot load receipt while offline.");
  }
  const { data, error } = await supabase.storage
    .from(RECEIPT_BUCKET)
    .createSignedUrl(receiptPath, 300);
  if (error || !data?.signedUrl) {
    throw new Error("Could not load receipt image right now.");
  }
  return data.signedUrl;
}

export async function deleteReceiptImage(receiptPath: string | null | undefined): Promise<void> {
  if (!receiptPath || receiptPath.startsWith("data:") || /^https?:\/\//i.test(receiptPath)) return;
  if (!supabase) return;
  try {
    await supabase.storage.from(RECEIPT_BUCKET).remove([receiptPath]);
  } catch {
    // Non-blocking cleanup
  }
}
