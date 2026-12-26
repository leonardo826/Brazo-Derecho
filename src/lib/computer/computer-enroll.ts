import {
  computerEnrollConfigured,
  computerEnrollLogLine,
  computerEnrollSecrets,
} from "@/lib/computer/computer-enroll-gate";
import { runOrgComputerEnroll, type OrgEnrollStore } from "@/lib/computer/org-enroll";
import type { VaultEnv } from "@/lib/credentials/crypto";

type LookupImpl = (hostname: string) => Promise<{ address: string; family: number }[]>;

export type ComputerEnrollEnv = VaultEnv & {
  COMPUTER_ENROLL_ORG_ID?: string;
  COMPUTER_ENROLL_MACHINE_ID?: string;
  COMPUTER_ENROLL_BASE_URL?: string;
  COMPUTER_LEASE_TOKEN?: string;
  DATABASE_URL?: string;
};

export async function runComputerEnroll(
  env: ComputerEnrollEnv = process.env,
  options: { store?: OrgEnrollStore; lookupImpl?: LookupImpl; log?: (line: string) => void } = {},
) {
  const log = options.log ?? (() => undefined);
  if (!computerEnrollConfigured(env)) return 0;
  const orgId = env.COMPUTER_ENROLL_ORG_ID?.trim() ?? "";
  const machineId = env.COMPUTER_ENROLL_MACHINE_ID?.trim() ?? "";
  const baseUrl = env.COMPUTER_ENROLL_BASE_URL?.trim() ?? "";
  try {
    const code = await runOrgComputerEnroll(
      { orgId, machineId, baseUrl, reassignFromQa: true },
      env,
      { store: options.store, lookupImpl: options.lookupImpl, log: () => undefined },
    );
    log(computerEnrollLogLine(orgId, machineId, code === 0, computerEnrollSecrets(env)));
    return code === 0 ? 0 : 1;
  } catch {
    log(computerEnrollLogLine(orgId, machineId, false, computerEnrollSecrets(env)));
    return 1;
  }
}
