'use strict';
const { spawnSync } = require('node:child_process');
const { readdirSync } = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, 'legacy');
const failed = [];
for (const file of readdirSync(dir).filter(f => f.endsWith('.js') && !f.startsWith('fake-')).sort()) {
  console.log('\n--- ' + file + ' ---');
  const result = spawnSync(process.execPath, [path.join(dir, file)], { stdio: 'inherit', windowsHide: true });
  if (result.status !== 0) failed.push(file);
}
if (failed.length) console.error('失败用例：' + failed.join(', '));
process.exitCode = failed.length ? 1 : 0;
