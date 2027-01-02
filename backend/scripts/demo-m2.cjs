'use strict';
const { randomBytes } = require('node:crypto');
const { mkdtemp, rm } = require('node:fs/promises');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { createRequire } = require('node:module');
const { pathToFileURL } = require('node:url');
const { once } = require('node:events');
const { MongoMemoryReplSet } = require('mongodb-memory-server-core');
const mongoose = require('mongoose');
const express = require('express');

async function buildPharmacy(output) {
  const root = resolve(__dirname, '../../frontend');
  const fromFrontend = createRequire(join(root, 'package.json'));
  const load = name => import(pathToFileURL(fromFrontend.resolve(name)).href);
  const { build } = await load('vite');
  const react = (await load('@vitejs/plugin-react')).default;
  const tailwind = (await load('@tailwindcss/vite')).default;
  // No project env files, proxy, external API or writes into the normal frontend build.
  await build({ root, configFile: false, envDir: false, logLevel: 'error',
    plugins: [react(), tailwind()],
    define: { 'import.meta.env.VITE_APP_MODE': '"pharmacy"', 'import.meta.env.VITE_API_URL': '""' },
    build: { outDir: output, emptyOutDir: false, sourcemap: false } });
}

async function main() {
  if (!['development', 'test', ''].includes((process.env.NODE_ENV || '').toLowerCase())) {
    throw new Error('Start the demo in a local development terminal.');
  }
  for (const key of Object.keys(process.env)) {
    if (key.startsWith('VITE_') || ['MONGO_URI', 'MONGODB_URI', 'AIDFAST_MAINTENANCE_URI', 'CORS_ORIGINS'].includes(key)) {
      delete process.env[key];
    }
  }
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.PHONE_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  const output = await mkdtemp(join(tmpdir(), 'aidfast-m2-'));
  let replica, listener, finish;
  const stop = new Promise(resolve => { finish = resolve; });
  process.once('SIGINT', finish);
  process.once('SIGTERM', finish);
  try {
    console.log('Preparing the local AidFast training site…');
    process.env.NODE_ENV = 'production';
    await buildPharmacy(output);
    process.env.NODE_ENV = 'development';
    replica = await MongoMemoryReplSet.create({
      binary: { version: '7.0.14' },
      instanceOpts: [{ ip: '127.0.0.1', args: process.platform === 'win32' ? [] : ['--nounixsocket'] }],
      replSet: { count: 1, storageEngine: 'wiredTiger', name: 'aidfastM2Demo', ip: '127.0.0.1' }
    });
    const target = new URL(replica.getUri());
    if (target.hostname !== '127.0.0.1' || !target.port) throw new Error('Expected local database');
    const { startDemoDatabase } = require('../dist/scripts/seedM2DemoBatches');
    const { app } = require('../dist/server');
    const { accounts } = await startDemoDatabase(target.port);
    const site = express();
    site.use((req, res, next) => {
      if (req.headers.host !== '127.0.0.1:' + req.socket.localPort) return res.sendStatus(403);
      res.set('Cache-Control', 'no-store');
      return req.path.startsWith('/api/') ? app(req, res, next) : next();
    });
    site.use(express.static(output));
    site.get('/{*rest}', (_req, res) => res.sendFile(join(output, 'index.html')));
    listener = site.listen(0, '127.0.0.1');
    await once(listener, 'listening');
    const base = 'http://127.0.0.1:' + listener.address().port;
    console.log('\nAidFast M2   ' + base + '/dashboard/inventory');
    console.log('Temporary training accounts for this session');
    for (const row of accounts) console.log(row.email, row.password);
    console.log('Ctrl+C ends this session and removes the demo data.');
    await stop;
  } finally {
    if (listener) await new Promise(resolve => listener.close(resolve));
    try { await mongoose.disconnect(); } finally {
      try { if (replica) await replica.stop(); } finally { await rm(output, { recursive: true, force: true }); }
    }
    process.off('SIGINT', finish);
    process.off('SIGTERM', finish);
  }
}

main().catch(error => {
  console.error('Could not start the AidFast demo.', error.message);
  process.exitCode = 1;
});
