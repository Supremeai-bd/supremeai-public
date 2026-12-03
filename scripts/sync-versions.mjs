#!/usr/bin/env node
/**
 * বাংলা মন্তব্য: package.json থেকে মূল ভার্সন এবং packages/contracts/* থেকে ক্যানোনিকাল কন্ট্রাক্টগুলো
 * Desktop, Android (Tauri v2), এবং VS Code Extension (.vsix)-এ স্বয়ংক্রিয়ভাবে সিঙ্ক করে।
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

function extractTomlSectionBody(tomlRaw, targetHeader) {
  const lines = String(tomlRaw || '').split(/\r?\n/);
  let currentSection = '';
  const captured = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      if (currentSection === targetHeader) captured.push(line);
      continue;
    }
    const headerMatch = trimmed.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
    if (headerMatch) {
      currentSection = headerMatch[1].trim();
      continue;
    }
    if (currentSection === targetHeader) {
      captured.push(line);
    }
  }
  return captured.join('\n');
}

/**
 * বাংলা মন্তব্য: রেগেক্স দিয়ে পুরো ফাইলের প্রথম `version =` না ধরে শুধুমাত্র `[package]` (বা `version.workspace = true` হলে `[workspace.package]`) সেকশন থেকে ভার্সন পড়ে।
 */
export function readCargoPackageVersion(cargoRaw) {
  const pkgBody = extractTomlSectionBody(cargoRaw, 'package');
  if (!pkgBody) return null;

  if (/^\s*version\.workspace\s*=\s*true\b/m.test(pkgBody)) {
    const wsBody = extractTomlSectionBody(cargoRaw, 'workspace.package');
    const wsMatch = wsBody.match(/^\s*version\s*=\s*"([^"]+)"/m);
    return wsMatch ? wsMatch[1] : null;
  }

  const match = pkgBody.match(/^\s*version\s*=\s*"([^"]+)"/m);
  return match ? match[1] : null;
}

/**
 * বাংলা মন্তব্য: শুধুমাত্র `[package]` (অথবা `version.workspace = true` থাকলে `[workspace.package]`) সেকশনের ভেতরের `version = "..."` লাইন আপডেট করে।
 */
export function writeCargoPackageVersion(cargoRaw, nextVersion) {
  const pkgBody = extractTomlSectionBody(cargoRaw, 'package');
  const targetSection = /^\s*version\.workspace\s*=\s*true\b/m.test(pkgBody)
    ? 'workspace.package'
    : 'package';

  const lines = String(cargoRaw || '').split(/\r?\n/);
  let currentSection = '';
  let replaced = false;

  const updated = lines.map((line) => {
    const trimmed = line.trim();
    const headerMatch = !trimmed.startsWith('#') && trimmed.match(/^\[([^\]]+)\]\s*(?:#.*)?$/);
    if (headerMatch) {
      currentSection = headerMatch[1].trim();
      return line;
    }
    if (!replaced && currentSection === targetSection && /^\s*version\s*=\s*"[^"]+"/.test(line)) {
      replaced = true;
      return line.replace(/^(\s*version\s*=\s*)"[^"]+"/, `$1"${nextVersion}"`);
    }
    return line;
  });

  return updated.join('\n');
}

// বাংলা মন্তব্য: কেবল source-বিহীন app entry বদলাব; dependency version/checksum কখনো নয়।
function cargoLockAppBlocks(raw, packageName) {
  return String(raw)
    .split(/(?=^\[\[package\]\]\r?$)/m)
    .map((block, index) => ({ block, index }))
    .filter(
      ({ block }) =>
        /^\[\[package\]\]/.test(block) &&
        block.match(/^name = "([^"]+)"/m)?.[1] === packageName &&
        !/^source = /m.test(block)
    );
}

export function readCargoLockPackageVersion(raw, packageName = 'supremeai-desktop') {
  const entries = cargoLockAppBlocks(raw, packageName);
  return entries.length === 1
    ? (entries[0].block.match(/^version = "([^"]+)"/m)?.[1] ?? null)
    : null;
}

export function writeCargoLockPackageVersion(raw, version, packageName = 'supremeai-desktop') {
  const entries = cargoLockAppBlocks(raw, packageName);
  if (entries.length !== 1 || !readCargoLockPackageVersion(raw, packageName)) {
    throw new Error('Cargo.lock requires exactly one local app entry; regenerate with cargo');
  }
  const { block } = entries[0];
  return raw.replace(block, block.replace(/^(version = )"[^"]+"/m, `$1"${version}"`));
}

export function runVersionSyncCli(argv = process.argv) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const checkOnly = argv.includes('--check');
  const pkg = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
  const version = pkg.version;

  if (!version || typeof version !== 'string') {
    console.error('Invalid version in package.json');
    process.exit(1);
  }

  const contractFiles = ['models.json', 'roles.json', 'themes.json', 'sync-protocol.json'];
  const tauriConfPath = path.join(root, 'src-tauri', 'tauri.conf.json');
  const cargoPath = path.join(root, 'src-tauri', 'Cargo.toml');
  const cargoLockPath = path.join(root, 'src-tauri', 'Cargo.lock');
  const cargoLockRaw = readFileSync(cargoLockPath, 'utf8');
  const cargoLockUpdated = writeCargoLockPackageVersion(cargoLockRaw, version);
  const vscodePkgPath = path.join(root, 'packages', 'vscode-extension', 'package.json');
  const contractsSrcDir = path.join(root, 'packages', 'contracts');
  const vscodeContractsDir = path.join(root, 'packages', 'vscode-extension', 'src', 'contracts');
  const versionJsonPath = path.join(root, 'version.json');
  const publicVersionJsonPath = path.join(root, 'public', 'version.json');

  if (checkOnly) {
    const drift = [];
    const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
    if (tauriConf.version !== version) {
      drift.push(`src-tauri/tauri.conf.json (${tauriConf.version} !== ${version})`);
    }
    const cargoRaw = readFileSync(cargoPath, 'utf8');
    const cargoVersion = readCargoPackageVersion(cargoRaw);
    if (cargoVersion !== version) {
      drift.push(`src-tauri/Cargo.toml (${cargoVersion || 'missing'} !== ${version})`);
    }
    if (readCargoLockPackageVersion(cargoLockRaw) !== version)
      drift.push('src-tauri/Cargo.lock app version mismatch');
    const vscodePkg = JSON.parse(readFileSync(vscodePkgPath, 'utf8'));
    if (vscodePkg.version !== version) {
      drift.push(`packages/vscode-extension/package.json (${vscodePkg.version} !== ${version})`);
    }
    const versionJson = JSON.parse(readFileSync(versionJsonPath, 'utf8'));
    if (versionJson.version !== version || versionJson.releaseTag !== `v${version}`) {
      drift.push(
        `version.json (${versionJson.version} / ${versionJson.releaseTag} !== ${version})`
      );
    }
    if (!existsSync(publicVersionJsonPath)) {
      drift.push('public/version.json (missing)');
    } else {
      const pubVersionJson = JSON.parse(readFileSync(publicVersionJsonPath, 'utf8'));
      if (pubVersionJson.version !== version || pubVersionJson.releaseTag !== `v${version}`) {
        drift.push(
          `public/version.json (${pubVersionJson.version} / ${pubVersionJson.releaseTag} !== ${version})`
        );
      }
    }
    for (const contractFile of contractFiles) {
      const srcRaw = readFileSync(path.join(contractsSrcDir, contractFile), 'utf8');
      let dstRaw;
      try {
        dstRaw = readFileSync(path.join(vscodeContractsDir, contractFile), 'utf8');
      } catch {
        drift.push(`packages/vscode-extension/src/contracts/${contractFile} (missing)`);
        continue;
      }
      if (srcRaw !== dstRaw) {
        drift.push(`packages/vscode-extension/src/contracts/${contractFile} (out of sync)`);
      }
    }
    if (drift.length > 0) {
      console.error(`Version/contract drift detected:\n  - ${drift.join('\n  - ')}`);
      process.exit(1);
    }
    console.log(`All 4 platform manifests and shared contracts verified at version ${version}`);
    return;
  }

  // 1. Tauri config (Desktop + Android)
  const tauriConf = JSON.parse(readFileSync(tauriConfPath, 'utf8'));
  tauriConf.version = version;
  writeFileSync(tauriConfPath, `${JSON.stringify(tauriConf, null, 2)}\n`);

  // 2. Cargo.toml ([package] section-aware update)
  const cargoRaw = readFileSync(cargoPath, 'utf8');
  const cargoUpdated = writeCargoPackageVersion(cargoRaw, version);
  writeFileSync(cargoPath, cargoUpdated);
  writeFileSync(cargoLockPath, cargoLockUpdated);

  // 3. VS Code Extension (VSIX)
  const vscodePkg = JSON.parse(readFileSync(vscodePkgPath, 'utf8'));
  vscodePkg.version = version;
  writeFileSync(vscodePkgPath, `${JSON.stringify(vscodePkg, null, 2)}\n`);

  // 4. Canonical Shared Contracts -> VS Code Extension
  mkdirSync(vscodeContractsDir, { recursive: true });
  for (const contractFile of contractFiles) {
    copyFileSync(
      path.join(contractsSrcDir, contractFile),
      path.join(vscodeContractsDir, contractFile)
    );
  }

  // 5. Canonical repo version.json + public/version.json (deployed statically to Cloudflare Pages)
  let versionJson = {
    version,
    tag: 'latest',
    releaseTag: `v${version}`,
    repo: 'Supremeai-bd/supremeai-public',
  };
  try {
    const existing = JSON.parse(readFileSync(versionJsonPath, 'utf8'));
    versionJson = {
      ...existing,
      version,
      releaseTag: `v${version}`,
    };
  } catch {
    // Use defaults
  }
  const formattedVersionJson = `${JSON.stringify(versionJson, null, 2)}\n`;
  writeFileSync(versionJsonPath, formattedVersionJson);
  mkdirSync(path.dirname(publicVersionJsonPath), { recursive: true });
  writeFileSync(publicVersionJsonPath, formattedVersionJson);

  console.log(
    `Synchronized Web, Desktop, Android APK, VS Code VSIX, shared contracts, version.json, and public/version.json to version ${version}`
  );
}

const isDirectExecution =
  Boolean(process.argv[1]) && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectExecution) {
  runVersionSyncCli(process.argv);
}
