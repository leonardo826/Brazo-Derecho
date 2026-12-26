const NAMES = [
  "COMPUTER_ENROLL_ORG_ID",
  "COMPUTER_ENROLL_MACHINE_ID",
  "COMPUTER_ENROLL_BASE_URL",
  "COMPUTER_LEASE_TOKEN",
] as const;

type GateEnv = {
  COMPUTER_ENROLL_ORG_ID?: string;
  COMPUTER_ENROLL_MACHINE_ID?: string;
  COMPUTER_ENROLL_BASE_URL?: string;
  COMPUTER_LEASE_TOKEN?: string;
  [key: string]: string | undefined;
};

/** Las cuatro tienen que estar y no vacías. Si falta alguna, el build no toca la base. */
export function computerEnrollConfigured(env: GateEnv): boolean {
  return NAMES.every((name) => Boolean(env[name]?.trim()));
}

const SAFE_ID = /^[A-Za-z0-9_-]{4,80}$/;

function visibleId(value: string, secrets: string[]) {
  if (!SAFE_ID.test(value)) return "-";
  if (secrets.some((secret) => secret && secret === value)) return "-";
  return value;
}

/** Solo orgId, machineId y OK o ERROR. Un id raro o igual a un secreto no se copia. */
export function computerEnrollLogLine(orgId: string, machineId: string, ok: boolean, secrets: string[] = []) {
  const org = visibleId(orgId, secrets);
  const machine = visibleId(machineId, secrets);
  return `computer-enroll orgId=${org} machineId=${machine} ${ok ? "OK" : "ERROR"}`;
}

export function computerEnrollSecrets(env: GateEnv) {
  return [env.COMPUTER_LEASE_TOKEN, env.DATABASE_URL, env.CREDENTIALS_MASTER_KEY]
    .map((value) => value?.trim() ?? "")
    .filter(Boolean);
}
