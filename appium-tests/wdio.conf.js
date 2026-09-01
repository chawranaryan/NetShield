const path = require('path');

exports.config = {
    // ── RUNNER CONFIGURATION ──────────────────────────────────────────────────
    runner: 'local',
    port: 4723,
    path: '/',
    
    // ── SPECIFICATIONS ────────────────────────────────────────────────────────
    specs: [
        './tests/**/*.js'
    ],
    exclude: [],

    // ── CAPABILITIES ──────────────────────────────────────────────────────────
    maxInstances: 1,
    capabilities: [{
        platformName: 'Android',
        'appium:automationName': 'UiAutomator2',
        'appium:deviceName': 'Android Emulator',
        'appium:platformVersion': '13.0',
        'appium:appPackage': 'com.example.netshield',
        'appium:appActivity': 'com.example.netshield.MainActivity',
        'appium:noReset': false,
        'appium:fullReset': false,
        'appium:autoGrantPermissions': true,
        'appium:newCommandTimeout': 300,
        'appium:ensureWebviewsHavePages': true,
        'appium:nativeWebScreenshot': true,
        'appium:chromedriverAutodownload': true
    }],

    // ── TEST CONFIGURATION ────────────────────────────────────────────────────
    logLevel: 'info',
    bail: 0,
    baseUrl: 'https://appassets.androidplatform.net',
    waitforTimeout: 15000,
    connectionRetryTimeout: 120000,
    connectionRetryCount: 3,

    services: ['appium'],

    framework: 'mocha',
    reporters: ['spec'],

    mochaOpts: {
        ui: 'bdd',
        timeout: 90000
    },

    // ── HOOKS ─────────────────────────────────────────────────────────────────
    before: async function (capabilities, specs) {
        const chai = require('chai');
        global.expect = chai.expect;
        global.assert = chai.assert;
    },

    beforeTest: async function (test, context) {
        console.log(`▶ Running Appium Test: ${test.title}`);
    },

    afterTest: async function (test, context, { error, result, duration, passed, retries }) {
        if (!passed) {
            console.log(`❌ Test Failed: ${test.title}`);
        } else {
            console.log(`✅ Test Passed: ${test.title} (${duration}ms)`);
        }
    }
};
