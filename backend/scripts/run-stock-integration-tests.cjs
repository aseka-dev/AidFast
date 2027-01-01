// Run via npm run test:day10 or npm run test:day11. Never connect to the application's configured database.
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
const { spawn } = require('node:child_process');
const path = require('node:path');

async function main() {
  const rs = await MongoMemoryReplSet.create({
    binary: { version: '7.0.14' },
    instanceOpts: [{ ip: '127.0.0.1', args: process.platform === 'win32' ? [] : ['--nounixsocket'] }],
    replSet: { count: 1, storageEngine: 'wiredTiger', name: 'aidfastDay10', ip: '127.0.0.1' }
  });
  try {
    const target = new URL(rs.getUri());
    if (target.hostname !== '127.0.0.1' || !target.port) throw new Error('Expected a local test database');
    const env = { ...process.env, AIDFAST_DAY10_LOCAL_PORT: target.port };
    for (const key of ['MONGO_URI', 'MONGODB_URI', 'JWT_SECRET', 'M2_D7_TEST_URI', 'AIDFAST_TEST_MONGODB_URI']) {
      delete env[key];
    }
    // Also run the central posting regression on its own database on the same temporary server.
    env.M2_D7_TEST_URI = rs.getUri('aidfast_d7_test');
    const suites = ['Stock.integration.test.js', 'stockPosting.integration.test.js'];
    if (process.argv.includes('--day11')) {
      env.AIDFAST_DAY11_LOCAL_PORT = target.port;
      suites.push('Transactions.integration.test.js');
    }
    const files = suites.map(file => path.join(__dirname, '../dist/tests', file));
    process.exitCode = await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, ['--test', ...files], { stdio: 'inherit', env });
      child.once('error', reject);
      child.once('exit', code => resolve(code ?? 1));
    });
  } finally {
    await rs.stop();
  }
}

main().catch(error => {
  console.error('Stock integration test setup failed.', error.message);
  process.exitCode = 1;
});
