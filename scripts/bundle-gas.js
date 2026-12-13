#!/usr/bin/env node
/**
 * @fileoverview 將 src/ 多模組打包為單一 GAS 檔案 dist-gas/Aeonics_AllInOne.gs，
 * 讓手動貼上部署的開源使用者只需建立 Code.gs 與 WebUI.html 兩個檔案即可完成安裝。
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist-gas');

const MODULE_ORDER = [
  'Constants.js',
  'CacheHelper.js',
  'LockHelper.js',
  'StorageInit.js',
  'AuditService.js',
  'ConfigService.js',
  'AuthService.js',
  'CalendarSourceService.js',
  'MirrorService.js',
  'EventEngine.js',
  'IcsBuilder.js',
  'ArchiverService.js',
  'SetupHelper.js',
  'WebAppController.js',
  'GatewayApi.js',
];

function stripNodeExportBlock(code) {
  return code
    .replace(/\n*if\s*\(\s*typeof\s+module\s*!==\s*'undefined'\s*&&\s*module\.exports\s*\)\s*\{[\s\S]*?\}\s*$/m, '')
    .trimEnd();
}

function buildBundle() {
  fs.mkdirSync(DIST_DIR, { recursive: true });

  const parts = [
    '/**',
    ' * Aeonics — All-in-One Google Apps Script Bundle',
    ' * License: GNU AGPL-3.0 (https://github.com/YuShyam/Aeonics)',
    ' *',
    ' * 使用方式（只需 2 個檔案）：',
    ' * 1. 將本檔案完整貼入 Apps Script 的 Code.gs',
    ' * 2. 新增 HTML 檔案命名為 WebUI，貼入同目錄下的 WebUI.html',
    ' * 3. 上方選擇 init 函式按「執行」，接著部署為 Web App 並在瀏覽器開啟即可！',
    ' */',
    '',
  ];

  for (const filename of MODULE_ORDER) {
    const filePath = path.join(SRC_DIR, filename);
    const raw = fs.readFileSync(filePath, 'utf8');
    const clean = stripNodeExportBlock(raw);
    parts.push('// ============================================================================');
    parts.push('// Module: ' + filename);
    parts.push('// ============================================================================');
    parts.push(clean);
    parts.push('');
  }

  const outGsPath = path.join(DIST_DIR, 'Aeonics_AllInOne.gs');
  fs.writeFileSync(outGsPath, parts.join('\n'), 'utf8');

  fs.copyFileSync(path.join(SRC_DIR, 'WebUI.html'), path.join(DIST_DIR, 'WebUI.html'));
  fs.copyFileSync(path.join(SRC_DIR, 'appsscript.json'), path.join(DIST_DIR, 'appsscript.json'));
  fs.copyFileSync(
    path.join(SRC_DIR, 'appsscript.mirror.json'),
    path.join(DIST_DIR, 'appsscript.mirror.json')
  );

  console.log('已產出手動部署包：');
  console.log(' - ' + path.relative(ROOT, outGsPath));
  console.log(' - dist-gas/WebUI.html');
  console.log(' - dist-gas/appsscript.json');
  console.log(' - dist-gas/appsscript.mirror.json');
}

buildBundle();
