#!/usr/bin/env node
import { runCli } from '../lib/cli.js';

runCli().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(String(error?.stack ?? error));
    process.exitCode = 1;
  },
);
