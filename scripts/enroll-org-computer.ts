function flag(name: string) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? (process.argv[index + 1] ?? "") : "";
}

function emit(fields: Record<string, string | number | boolean>) {
  process.stdout.write(`${JSON.stringify(fields)}\n`);
}

function refuseTokenOnArgv(token: string) {
  if (!token) return false;
  if (process.argv.some((arg) => arg.includes(token))) {
    process.stderr.write("rechazo: el token no va en argumentos\n");
    return true;
  }
  return false;
}

async function main() {
  const token = process.env.COMPUTER_LEASE_TOKEN?.trim() ?? "";
  if (refuseTokenOnArgv(token)) return 2;
  const { runOrgComputerEnroll } = await import("../src/lib/computer/org-enroll");
  try {
    return await runOrgComputerEnroll(
      {
        email: flag("--email"),
        orgId: flag("--org-id"),
        machineId: flag("--machine-id"),
        baseUrl: flag("--base-url"),
        dryRun: process.argv.includes("--dry-run"),
        reassignFromQa: process.argv.includes("--reassign-from-qa"),
      },
      process.env,
      { log: (fields) => emit(fields) },
    );
  } finally {
    try {
      const { prisma } = await import("../src/lib/prisma");
      await prisma.$disconnect();
    } catch {
      // No se imprime el fallo: puede arrastrar un valor del entorno.
    }
  }
}

main()
  .then((code) => {
    process.exit(code);
  })
  .catch(async () => {
    process.stderr.write("rechazo: fallo del comando\n");
    try {
      const { prisma } = await import("../src/lib/prisma");
      await prisma.$disconnect();
    } catch {
      // No se imprime el fallo: puede arrastrar un valor del entorno.
    }
    process.exit(1);
  });
