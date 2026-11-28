import { describe, expect, it } from "vitest";
import {
  buildKeeperBackupFilename,
  createEncryptedKeeperBackup,
  decryptKeeperBackup,
  KEEPER_BACKUP_FORMAT,
} from "./backup";
import { createDemoSeed } from "./demoData";

describe("encrypted Keeper backup", () => {
  it("encrypts and decrypts a full household snapshot round-trip", async () => {
    const seed = createDemoSeed();
    const raw = await createEncryptedKeeperBackup(
      {
        profile: seed.currentUser,
        household: seed.household,
        members: seed.members,
        transactions: seed.transactions,
        needs: seed.needs,
        bills: seed.bills,
        billPayments: [],
      },
      "house-secret-99",
    );

    const parsedEnvelope = JSON.parse(raw) as { format: string; ciphertext: string };
    expect(parsedEnvelope.format).toBe(KEEPER_BACKUP_FORMAT);
    // Plaintext transaction descriptions should not appear in ciphertext envelope
    expect(raw).not.toContain(seed.transactions[0]?.description ?? "nonexistent");

    const restored = await decryptKeeperBackup(raw, "house-secret-99");
    expect(restored.household.id).toBe(seed.household.id);
    expect(restored.household.name).toBe(seed.household.name);
    expect(restored.transactions.length).toBe(seed.transactions.length);
    expect(restored.needs.length).toBe(seed.needs.length);
    expect(restored.bills.length).toBe(seed.bills.length);
    expect(restored.exportedBy.email).toBe(seed.currentUser.email);
  });

  it("rejects passphrases shorter than 6 characters", async () => {
    const seed = createDemoSeed();
    await expect(
      createEncryptedKeeperBackup(
        {
          profile: seed.currentUser,
          household: seed.household,
          members: seed.members,
          transactions: seed.transactions,
          needs: seed.needs,
          bills: seed.bills,
          billPayments: [],
        },
        "12345",
      ),
    ).rejects.toThrow("at least 6 characters");
  });

  it("fails cleanly on wrong passphrase or tampered ciphertext", async () => {
    const seed = createDemoSeed();
    const raw = await createEncryptedKeeperBackup(
      {
        profile: seed.currentUser,
        household: seed.household,
        members: seed.members,
        transactions: seed.transactions,
        needs: seed.needs,
        bills: seed.bills,
        billPayments: [],
      },
      "correct-passphrase",
    );

    await expect(decryptKeeperBackup(raw, "wrong-passphrase")).rejects.toThrow(
      "Wrong passphrase or damaged backup file.",
    );

    const tampered = JSON.parse(raw) as { ciphertext: string };
    tampered.ciphertext = `A${tampered.ciphertext.slice(1)}`;
    await expect(
      decryptKeeperBackup(JSON.stringify(tampered), "correct-passphrase"),
    ).rejects.toThrow("Wrong passphrase or damaged backup file.");
  });

  it("rejects malformed or non-Keeper files", async () => {
    await expect(decryptKeeperBackup("not-json", "123456")).rejects.toThrow(
      "not a valid Keeper backup",
    );
    await expect(decryptKeeperBackup(JSON.stringify({ hello: "world" }), "123456")).rejects.toThrow(
      "not a valid Keeper backup",
    );
  });

  it("builds a clean dated .keeper filename", () => {
    const name = buildKeeperBackupFilename("Msasani Flat 4B!", new Date("2026-11-28T10:00:00Z"));
    expect(name).toBe("keeper-backup-msasani-flat-4b-2026-11-28.keeper");
  });
});
