// Run the stock integration suites against a disposable local replica set only.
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
    const all = process.argv.includes('--m2');
    const day11 = process.argv.includes('--day11');
    const day12 = all || process.argv.includes('--day12');
    const suites = ['stockPosting.integration.test.js'];
    if (all) {
      env.AIDFAST_DAY9_LOCAL_PORT = target.port;
      env.AIDFAST_M2_LOCAL_PORT = target.port;
      env.AIDFAST_DAY12_LOCAL_PORT = target.port;
      suites.push('Stock.integration.test.js', 'Adjustments.integration.test.js',
        'stockAdjustmentService.test.js', 'EligibleStock.test.js', 'StockSchemas.test.js',
        'stockPostingRules.test.js', 'stockCalculations.test.js',
        'inventoryReconciliation.integration.test.js');
    } else if (day11) {
      env.AIDFAST_DAY11_LOCAL_PORT = target.port;
      suites.push('Stock.integration.test.js', 'Transactions.integration.test.js');
    } else if (day12) {
      env.AIDFAST_DAY12_LOCAL_PORT = target.port;
      suites.push('Adjustments.integration.test.js', 'stockAdjustmentService.test.js');
    } else {
      suites.push('Stock.integration.test.js');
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
