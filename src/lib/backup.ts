import { Capacitor, registerPlugin } from "@capacitor/core";
import type {
  BillPaymentRecord,
  Household,
  HouseholdMember,
  HouseholdNeed,
  Profile,
  RecurringBill,
  Transaction,
} from "../types";

export const KEEPER_BACKUP_FORMAT = "keeper-backup-v1";
const PBKDF2_ITERATIONS = 150_000;

interface NativeBackupExporterPlugin {
  saveAndShareFile(options: {
    filename: string;
    base64: string;
    mimeType: string;
    chooserTitle?: string;
  }): Promise<{ savedToDownloads: boolean; filename: string }>;
}

const NativeBackupExporter = registerPlugin<NativeBackupExporterPlugin>("PdfExporter");

export interface KeeperBackupPayload {
  exportedAt: string;
  exportedBy: {
    id: string;
    fullName: string;
    email: string;
  };
  household: Household;
  members: HouseholdMember[];
  transactions: Transaction[];
  needs: HouseholdNeed[];
  bills: RecurringBill[];
  billPayments: BillPaymentRecord[];
}

export interface EncryptedKeeperBackupEnvelope {
  format: typeof KEEPER_BACKUP_FORMAT;
  createdAt: string;
  householdName: string;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  ciphertext: string;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
    binary += String.fromCharCode(...sub);
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

async function deriveAesKey(
  passphrase: string,
  salt: Uint8Array<ArrayBuffer>,
  iterations: number,
  usage: KeyUsage[],
): Promise<CryptoKey> {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error("Encryption is not supported on this device.");
  }
  const keyMaterial = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(passphrase),
    "PBKDF2",
    false,
    ["deriveKey"],
  );
  return crypto.subtle.deriveKey(
    {
      name: "PBKDF2",
      salt,
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    usage,
  );
}

export function buildKeeperBackupFilename(householdName: string, date = new Date()): string {
  const slug =
    householdName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "household";
  const isoDate = date.toISOString().slice(0, 10);
  return `keeper-backup-${slug}-${isoDate}.keeper`;
}

export async function createEncryptedKeeperBackup(
  input: {
    profile: Profile;
    household: Household;
    members: HouseholdMember[];
    transactions: Transaction[];
    needs: HouseholdNeed[];
    bills: RecurringBill[];
    billPayments: BillPaymentRecord[];
  },
  passphrase: string,
): Promise<string> {
  if (passphrase.trim().length < 6) {
    throw new Error("Passphrase must be at least 6 characters.");
  }

  const now = new Date().toISOString();
  const payload: KeeperBackupPayload = {
    exportedAt: now,
    exportedBy: {
      id: input.profile.id,
      fullName: input.profile.full_name,
      email: input.profile.email,
    },
    household: input.household,
    members: input.members,
    transactions: input.transactions,
    needs: input.needs,
    bills: input.bills,
    billPayments: input.billPayments,
  };

  const salt = new Uint8Array(new ArrayBuffer(16));
  const iv = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(salt);
  crypto.getRandomValues(iv);

  const key = await deriveAesKey(passphrase, salt, PBKDF2_ITERATIONS, ["encrypt"]);
  const plaintext = new TextEncoder().encode(JSON.stringify(payload));
  const encryptedBuffer = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, plaintext);

  const envelope: EncryptedKeeperBackupEnvelope = {
    format: KEEPER_BACKUP_FORMAT,
    createdAt: now,
    householdName: input.household.name,
    kdf: "PBKDF2-SHA256",
    iterations: PBKDF2_ITERATIONS,
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(encryptedBuffer)),
  };

  return JSON.stringify(envelope, null, 2);
}

export async function decryptKeeperBackup(
  rawText: string,
  passphrase: string,
): Promise<KeeperBackupPayload> {
  let envelope: Partial<EncryptedKeeperBackupEnvelope>;
  try {
    envelope = JSON.parse(rawText) as Partial<EncryptedKeeperBackupEnvelope>;
  } catch {
    throw new Error("This file is not a valid Keeper backup.");
  }

  if (
    envelope.format !== KEEPER_BACKUP_FORMAT ||
    envelope.kdf !== "PBKDF2-SHA256" ||
    typeof envelope.salt !== "string" ||
    typeof envelope.iv !== "string" ||
    typeof envelope.ciphertext !== "string" ||
    typeof envelope.iterations !== "number" ||
    envelope.iterations < 10_000
  ) {
    throw new Error("This file is not a valid Keeper backup.");
  }

  try {
    const salt = base64ToBytes(envelope.salt);
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ciphertext);
    const key = await deriveAesKey(passphrase, salt, envelope.iterations, ["decrypt"]);
    const decrypted = await crypto.subtle.decrypt({ name: "AES-GCM", iv }, key, ciphertext);
    const parsed = JSON.parse(new TextDecoder().decode(decrypted)) as KeeperBackupPayload;
    if (!parsed?.household || !Array.isArray(parsed.transactions)) {
      throw new Error("Backup contents are incomplete.");
    }
    return parsed;
  } catch {
    throw new Error("Wrong passphrase or damaged backup file.");
  }
}

export async function exportKeeperBackupFile(
  content: string,
  filename: string,
): Promise<{ savedToDownloads: boolean }> {
  if (Capacitor.isNativePlatform()) {
    const bytes = new TextEncoder().encode(content);
    const base64 = bytesToBase64(bytes);
    const res = await NativeBackupExporter.saveAndShareFile({
      filename,
      base64,
      mimeType: "application/octet-stream",
      chooserTitle: "Save or share Keeper backup",
    });
    return { savedToDownloads: Boolean(res?.savedToDownloads) };
  }

  const blob = new Blob([content], { type: "application/octet-stream" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { savedToDownloads: true };
}
