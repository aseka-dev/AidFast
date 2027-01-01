// Run day-specific or complete M2 suites against a disposable replica set, never the app database.
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const path = require('node:path');

async function main() {
  const modes = ['--day10', '--day11', '--day12', '--m2'];
  const selected = process.argv.slice(2);
  if (selected.some(arg => !modes.includes(arg)) || selected.length > 1) {
    throw new Error('Choose one of --day10, --day11, --day12, or --m2');
  }
  const mode = selected[0] || '--day10';
  const rs = await MongoMemoryReplSet.create({
    binary: { version: '7.0.14' },
    instanceOpts: [{ ip: '127.0.0.1', args: process.platform === 'win32' ? [] : ['--nounixsocket'] }],
    replSet: { count: 1, storageEngine: 'wiredTiger', name: 'aidfastM2Demo', ip: '127.0.0.1' }
  });
  try {
    const target = new URL(rs.getUri());
    if (target.hostname !== '127.0.0.1' || !target.port) throw new Error('Expected a local test database');
    const env = { ...process.env };
    for (const key of ['MONGO_URI', 'MONGODB_URI', 'JWT_SECRET', 'M2_D7_TEST_URI', 'AIDFAST_TEST_MONGODB_URI']) {
      delete env[key];
    }
    // Also run the central posting regression on its own database on the same temporary server.
    env.M2_D7_TEST_URI = rs.getUri('aidfast_d7_test');
    let suites;
    if (mode === '--m2') {
      for (const key of ['AIDFAST_DAY10_LOCAL_PORT', 'AIDFAST_DAY11_LOCAL_PORT',
        'AIDFAST_DAY12_LOCAL_PORT', 'AIDFAST_M2_LOCAL_PORT']) env[key] = target.port;
      env.AIDFAST_DAY9_LOCAL_PORT = target.port;
      suites = [
        'Stock.integration.test.js', 'Transactions.integration.test.js', 'Adjustments.integration.test.js',
        'stockAdjustmentService.test.js', 'stockAdjustmentRules.test.js',
        'adjustmentRules.test.js', 'auditTrail.test.js', 'EligibleStock.test.js', 'StockSchemas.test.js',
        'stockPostingRules.test.js', 'stockCalculations.test.js', 'inventoryReconciliation.integration.test.js',
        'finalInventory.integration.test.js'
      ];
    } else if (mode === '--day12') {
      env.AIDFAST_DAY12_LOCAL_PORT = target.port;
      suites = ['Stock.integration.test.js', 'Adjustments.integration.test.js',
        'stockAdjustmentService.test.js', 'stockAdjustmentRules.test.js'];
    } else if (mode === '--day11') {
      env.AIDFAST_DAY11_LOCAL_PORT = target.port;
      suites = ['Stock.integration.test.js', 'Transactions.integration.test.js'];
    } else {
      env.AIDFAST_DAY10_LOCAL_PORT = target.port;
      suites = ['Stock.integration.test.js'];
    }
    suites.push('stockPosting.integration.test.js');
    const files = suites.map(file => path.join(__dirname, '../dist/tests', file))
      .filter(file => fs.existsSync(file));
    if (files.length !== suites.length) throw new Error('A selected M2 test file is missing after build');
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
