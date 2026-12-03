// Runs the WhatsApp ticket tests with Node's built-in test runner + the already-installed ts-node.
// Cross-platform (sets env vars here instead of in the npm script). No extra dependencies.
const { spawnSync } = require('node:child_process');

const result = spawnSync(
  process.execPath,
  ['--no-experimental-strip-types', '--require', 'ts-node/register', '--test', 'src/services/__tests__/whatsappTickets.test.ts', 'src/services/__tests__/phoneOtp.test.ts', 'src/lib/seating/__tests__/seatMap.test.ts', 'src/services/__tests__/bookingEmail.test.ts', 'src/lib/__tests__/zip.test.ts', 'src/services/__tests__/qrTicketToken.test.ts', 'src/lib/events/__tests__/coverImage.test.ts', 'src/lib/whatsapp/__tests__/provider.test.ts'],
  {
    stdio: 'inherit',
    env: {
      ...process.env,
      TS_NODE_TRANSPILE_ONLY: 'true',
      TS_NODE_COMPILER_OPTIONS: JSON.stringify({ module: 'commonjs', moduleResolution: 'node' }),
    },
  },
);
process.exit(result.status ?? 1);
