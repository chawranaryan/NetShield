/**
 * NetShield Security Reports — Self-Contained Generator
 * Copies node_modules from appium-tests if needed, then generates reports.
 * Usage: node run-security-reports.js   (from appium-tests directory)
 */

const path = require('path');
const fs   = require('fs');

const ROOT      = path.resolve(__dirname, '..');
const SRC_JS    = path.join(ROOT, 'Vulnerability Test Results', 'generate-security-excel.js');
const OUT_DIR   = path.join(ROOT, 'Vulnerability Test Results');

console.log('🛡️  NetShield Security Report Generator');
console.log('📂 Output:', OUT_DIR);

// Patch __dirname for the loaded module so OUT_DIR points to the right folder
process.chdir(OUT_DIR);

// Run the generator directly
require(SRC_JS);
