#!/usr/bin/env node
import { getConfig } from '../src/config.mjs';
import { BrokerServer } from '../src/daemon/server.mjs';

const config = getConfig();
const server = new BrokerServer({ config });

await server.start();

const shutdown = async () => {
  await server.stop();
  process.exit(0);
};

process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
