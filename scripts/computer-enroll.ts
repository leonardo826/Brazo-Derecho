import {
  computerEnrollConfigured,
  computerEnrollLogLine,
  computerEnrollSecrets,
} from "../src/lib/computer/computer-enroll-gate";

async function main() {
  if (!computerEnrollConfigured(process.env)) return 0;
  const { runComputerEnroll } = await import("../src/lib/computer/computer-enroll");
  try {
    return await runComputerEnroll(process.env, {
      log: (line) => {
        process.stdout.write(`${line}\n`);
      },
    });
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
    const orgId = process.env.COMPUTER_ENROLL_ORG_ID?.trim() ?? "";
    const machineId = process.env.COMPUTER_ENROLL_MACHINE_ID?.trim() ?? "";
    process.stdout.write(`${computerEnrollLogLine(orgId, machineId, false, computerEnrollSecrets(process.env))}\n`);
    try {
      const { prisma } = await import("../src/lib/prisma");
      await prisma.$disconnect();
    } catch {
      // No se imprime el fallo: puede arrastrar un valor del entorno.
    }
    process.exit(1);
  });
