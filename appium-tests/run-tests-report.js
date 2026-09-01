/**
 * NetShield — Mocha Self-Reporter
 * Runs all E2E tests and writes a plain-text results file.
 * Usage: node run-tests-report.js
 */

const Mocha  = require('mocha');
const path   = require('path');
const fs     = require('fs');

const RESULTS_FILE = path.join(__dirname, 'test-results.txt');

const mocha = new Mocha({ timeout: 120000, reporter: 'spec' });
mocha.addFile(path.join(__dirname, 'tests', 'e2e-app-frontend.test.js'));

const outLines = [];
const origLog  = console.log.bind(console);
console.log = (...args) => { outLines.push(args.join(' ')); origLog(...args); };

mocha.run(failures => {
    console.log = origLog;

    const summary = [
        '='.repeat(60),
        '  NETSHIELD APPIUM E2E — TEST RESULTS',
        '='.repeat(60),
        ...outLines,
        '='.repeat(60),
        'EXIT CODE: ' + failures,
        failures === 0 ? 'STATUS: ALL TESTS PASSED ✅' : 'STATUS: ' + failures + ' TESTS FAILED ❌',
        '='.repeat(60),
    ].join('\n');

    try {
        fs.writeFileSync(RESULTS_FILE, summary, 'utf8');
        origLog('\n📄 Results written to: ' + RESULTS_FILE);
    } catch (e) {
        origLog('Warning: could not write results file:', e.message);
    }

    process.exitCode = failures ? 1 : 0;
});

