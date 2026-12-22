#!/usr/bin/env node
require('../config/env');
const { sequelize } = require('../models');
const authService = require('../services/authService');

function parseArgs(argv) {
  const [command, ...rest] = argv;
  const flags = {};
  for (let index = 0; index < rest.length; index += 1) {
    const token = rest[index];
    if (!token.startsWith('--')) throw new Error(`Argumen tidak dikenal: ${token}`);
    const key = token.slice(2);
    if (key === 'password-stdin') {
      flags[key] = true;
      continue;
    }
    const value = rest[index + 1];
    if (value === undefined || value.startsWith('--')) throw new Error(`Nilai untuk --${key} wajib diisi.`);
    flags[key] = value;
    index += 1;
  }
  return { command, flags };
}

function readStdinPassword() {
  return new Promise((resolve, reject) => {
    let data = '';
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => { data += chunk; });
    process.stdin.on('end', () => resolve(data.replace(/\r?\n$/, '')));
    process.stdin.on('error', reject);
  });
}

function promptHidden(label) {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(new Error('Input password interaktif membutuhkan terminal TTY. Gunakan --password-stdin untuk otomasi.'));
      return;
    }
    const { stdin, stdout } = process;
    const wasRaw = Boolean(stdin.isRaw);
    let value = '';
    stdout.write(label);

    const cleanup = () => {
      stdin.removeListener('data', onData);
      stdin.setRawMode(wasRaw);
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const char of chunk) {
        if (char === '\u0003') {
          cleanup();
          stdout.write('\n');
          reject(new Error('Dibatalkan.'));
          return;
        }
        if (char === '\r' || char === '\n') {
          cleanup();
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (char === '\u007f' || char === '\b') {
          value = value.slice(0, -1);
          continue;
        }
        if (char >= ' ') value += char;
      }
    };

    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');
    stdin.on('data', onData);
  });
}

async function readPassword(flags, { confirm = true } = {}) {
  if (flags['password-stdin']) return readStdinPassword();
  const password = await promptHidden('Password: ');
  if (confirm) {
    const repeated = await promptHidden('Ulangi password: ');
    if (password !== repeated) throw new Error('Password tidak sama.');
  }
  return password;
}

function printUsage() {
  console.log(`Pemakaian:
  npm run auth:create-user -- --username <username> --role <admin|supervisor|site_employee> --name "<nama>"
  npm run auth:list-users
  npm run auth:reset-password -- --username <username>
  npm run auth:set-status -- --username <username> --status <active|inactive>

Opsi tambahan: --password-stdin untuk membaca password dari stdin (otomasi/CI).`);
}

async function main() {
  const { command, flags } = parseArgs(process.argv.slice(2));
  if (!command || command === 'help' || flags.help) {
    printUsage();
    return;
  }

  if (command === 'create-user') {
    if (!flags.username || !flags.role || !flags.name) {
      throw new Error('create-user membutuhkan --username, --role, dan --name.');
    }
    const password = await readPassword(flags);
    const user = await authService.createUser({
      username: flags.username,
      name: flags.name,
      role: flags.role,
      password,
    });
    console.log(`User dibuat: ${user.username} (${user.role})`);
    return;
  }

  if (command === 'list-users') {
    const users = await authService.listUsers();
    if (!users.length) {
      console.log('Belum ada user.');
      return;
    }
    for (const user of users) {
      console.log([
        user.username,
        user.role,
        user.status,
        user.name,
        `last_login=${user.last_login_at ? new Date(user.last_login_at).toISOString() : '-'}`,
      ].join(' | '));
    }
    return;
  }

  if (command === 'reset-password') {
    if (!flags.username) throw new Error('reset-password membutuhkan --username.');
    const password = await readPassword(flags);
    const user = await authService.resetUserPassword({ username: flags.username, password });
    console.log(`Password direset untuk ${user.username}. Semua sesi lama sudah dicabut.`);
    return;
  }

  if (command === 'set-status') {
    if (!flags.username || !flags.status) throw new Error('set-status membutuhkan --username dan --status.');
    const user = await authService.setUserStatus({ username: flags.username, status: flags.status });
    console.log(`Status ${user.username} sekarang: ${flags.status}.`);
    return;
  }

  throw new Error(`Perintah tidak dikenal: ${command}`);
}

main()
  .catch((error) => {
    console.error(`Gagal: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sequelize.close().catch(() => {});
  });
