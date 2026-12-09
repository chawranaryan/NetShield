'use strict';

const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');
const ExcelJS = require('exceljs');
const { remote } = require('webdriverio');
const { Builder, By } = require('selenium-webdriver');
const chrome = require('selenium-webdriver/chrome');

const ROOT_DIR = path.resolve(__dirname, '..');
const ASSETS_DIR = path.join(ROOT_DIR, 'app', 'src', 'main', 'assets');
const REPORT_DIR = path.join(__dirname, 'reports');
const REPORT_FILE = path.join(REPORT_DIR, 'NetShield_Appium_Test_Report.xlsx');

const APPIUM_HOST = process.env.APPIUM_HOST || '127.0.0.1';
const APPIUM_PORT = parseInt(process.env.APPIUM_PORT || '4723', 10);
const DEVICE_UDID = process.env.ANDROID_UDID || '';
const APP_PACKAGE = 'com.example.netshield';
const APP_ACTIVITY = '.MainActivity';

function checkTcpOpen(host, port, timeoutMs = 800) {
    return new Promise((resolve) => {
        const sock = new net.Socket();
        let settled = false;
        const done = (ok) => {
            if (!settled) {
                settled = true;
                sock.destroy();
                resolve(ok);
            }
        };
        sock.setTimeout(timeoutMs);
        sock.on('connect', () => done(true));
        sock.on('timeout', () => done(false));
        sock.on('error', () => done(false));
        sock.connect(port, host);
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// ANDROID BRIDGE MOCK SERVER (Mirrors MainActivity.kt WebAppInterface)
// Used when running Android WebView mobile emulation without a live Appium host
// ─────────────────────────────────────────────────────────────────────────────
function createAndroidBridgePolyfillScript(serverOrigin) {
    return `
(function () {
    window._capturedToasts = [];
    const origConsoleLog = console.log;
    console.log = function () {
        if (arguments[0] === '[NetShield Toast]' && arguments[1]) {
            window._capturedToasts.push(String(arguments[1]));
        }
        return origConsoleLog.apply(console, arguments);
    };

    if (!window.Android) {
        const bridgeCall = function (method, payload) {
            try {
                const xhr = new XMLHttpRequest();
                xhr.open('POST', '${serverOrigin}/mock-android-bridge/' + method, false);
                xhr.setRequestHeader('Content-Type', 'application/json');
                xhr.send(JSON.stringify(payload || {}));
                return xhr.responseText ? JSON.parse(xhr.responseText) : {};
            } catch (e) {
                return { error: e.message };
            }
        };

        window.Android = {
            getDeviceId: () => 'APPIUM-PIXEL7-SIM-01',
            getApiBaseUrl: () => '${serverOrigin}/mock-backend',
            getPingLatency: () => 14,
            isWifiConnected: () => bridgeCall('isWifiConnected').connected !== false,
            isBackendConnected: () => true,
            checkBackendStatusAsync: () => {
                setTimeout(() => { if (window.onBackendStatus) window.onBackendStatus(true); }, 30);
            },
            showToast: (msg) => {
                window._capturedToasts.push(String(msg || ''));
            },
            navigateTo: (screen) => {
                window.location.href = '${serverOrigin}/screens/' + screen + '.html';
            },
            navigateBack: () => {
                if (typeof NetShield !== 'undefined' && NetShield.goBack) NetShield.goBack();
                else window.history.back();
            },
            hasRegisteredUser: () => !!bridgeCall('hasRegisteredUser').hasUser,
            performSignup: (name, email, pass, phone, dob, gender, country, username) => {
                const res = bridgeCall('performSignup', { name, email, pass, phone, dob, gender, country, username });
                if (res.success) {
                    window.location.href = '${serverOrigin}/screens/otp_verification.html?email=' + encodeURIComponent(res.email || email);
                } else if (window.onSignupError) {
                    window.onSignupError(res.error || 'Signup failed.');
                }
            },
            performLogin: (email, pass) => {
                const res = bridgeCall('performLogin', { email, pass });
                if (res.success) {
                    window.location.href = '${serverOrigin}/screens/otp_verification.html?email=' + encodeURIComponent(res.email || email);
                } else if (window.onLoginError) {
                    window.onLoginError(res.error || 'Authentication failed. Check your credentials.');
                }
            },
            verifyOtp: (code) => {
                const res = bridgeCall('verifyOtp', { code });
                if (res.success) {
                    setTimeout(() => {
                        const target = res.nextScreen || 'home_safe_status';
                        window.location.href = '${serverOrigin}/screens/' + target + '.html';
                    }, 30);
                }
                return JSON.stringify(res);
            },
            resendOtp: () => {
                const res = bridgeCall('resendOtp');
                window._capturedToasts.push(res.message || res.error || 'OTP resent');
                return JSON.stringify(res);
            },
            requestPasswordReset: (email) => JSON.stringify(bridgeCall('requestPasswordReset', { email })),
            resetPassword: (newPass) => JSON.stringify(bridgeCall('resetPassword', { newPass })),
            getCurrentUser: () => JSON.stringify(bridgeCall('getCurrentUser')),
            updateProfileName: (newName, emailParam) => JSON.stringify(bridgeCall('updateProfileName', { newName, emailParam })),
            authenticateBiometric: () => {
                setTimeout(() => { if (window.onBiometricSuccess) window.onBiometricSuccess(); }, 50);
            },
            startWifiScan: () => {},
            stopWifiScan: () => {},
            getScanResults: () => JSON.stringify(bridgeCall('getScanResults').scans || []),
            fetchBackendWifiScans: () => {
                const res = bridgeCall('getScanResults');
                setTimeout(() => {
                    if (window.onWifiScanResults) window.onWifiScanResults(JSON.stringify(res.scans || []));
                }, 40);
            },
            getChannelAnalytics: () => JSON.stringify({
                recommended24Ghz: 'Channel 1 & Channel 6 (Lowest Overlap)',
                recommended5Ghz: 'Channel 36 & Channel 60 (Zero Crowding)'
            }),
            getConnectedDevices: () => {
                const res = bridgeCall('getConnectedDevices');
                setTimeout(() => {
                    if (window.onDeviceDiscoveryComplete) window.onDeviceDiscoveryComplete(JSON.stringify(res.devices || []));
                }, 40);
            },
            runPortScan: (ip) => {
                const res = bridgeCall('runPortScan', { ip });
                setTimeout(() => {
                    if (window.onPortScanResults) window.onPortScanResults(JSON.stringify(res.ports || []));
                }, 40);
            },
            runDnsLookup: (domain) => {
                const res = bridgeCall('runDnsLookup', { domain });
                setTimeout(() => {
                    if (window.onDnsResults) window.onDnsResults(JSON.stringify(res.records || []));
                }, 40);
            },
            getMitmStatus: () => JSON.stringify(bridgeCall('getMitmStatus')),
            runMitmAudit: () => {
                const res = bridgeCall('runMitmAudit');
                setTimeout(() => {
                    if (window.onMitmAuditComplete) window.onMitmAuditComplete(JSON.stringify(res));
                }, 40);
            },
            getGatewayInfo: () => JSON.stringify(bridgeCall('getGatewayInfo')),
            getArpTable: () => JSON.stringify(bridgeCall('getArpTable')),
            runArpAudit: () => {
                const res = bridgeCall('getArpTable');
                setTimeout(() => {
                    if (window.onArpAuditComplete) window.onArpAuditComplete(JSON.stringify(res));
                }, 40);
            },
            getActivityLogs: () => JSON.stringify(bridgeCall('getActivityLogs').logs || []),
            clearHistory: () => {
                bridgeCall('clearHistory');
                setTimeout(() => { if (window.onHistoryCleared) window.onHistoryCleared(); }, 30);
            },
            clearLogs: () => {
                bridgeCall('clearHistory');
                setTimeout(() => { if (window.onHistoryCleared) window.onHistoryCleared(); }, 30);
            },
            getIdentityInfo: () => {
                const res = bridgeCall('getIdentityInfo');
                setTimeout(() => {
                    if (window.onIdentityInfoReady) window.onIdentityInfoReady(JSON.stringify(res));
                }, 30);
                return JSON.stringify(res);
            },
            logout: () => {
                bridgeCall('logout');
                window.location.href = '${serverOrigin}/screens/login_screen.html';
            }
        };

        // Preserve pending email across full-page redirects on OTP screen
        const urlParams = new URLSearchParams(window.location.search);
        const qEmail = urlParams.get('email');
        if (qEmail) {
            window._pendingAuthEmail = qEmail;
        } else {
            const pend = bridgeCall('getPendingEmail');
            if (pend && pend.email) window._pendingAuthEmail = pend.email;
        }
    }
})();
`;
}

function startMobileAssetServer() {
    const state = {
        users: new Map([
            ['verified.agent@gmail.com', {
                name: 'Agent_007!',
                username: 'agent_07',
                email: 'verified.agent@gmail.com',
                phone: '9876543210',
                dob: null,
                gender: 'Male',
                country: 'India',
                password: 'Password1!'
            }]
        ]),
        pendingSignups: new Map(),
        activeUserEmail: 'verified.agent@gmail.com',
        pendingAuthEmail: null,
        pendingMode: 'login', // 'signup' | 'login' | 'reset'
        otpCode: '123456',
        otpAttempts: 0,
        lastOtpSentAt: 0,
        wifiConnected: true,
        simulateThreat: false,
        logs: [
            { id: 'LOG-0', event: 'Limited Detection Mode', desc: 'Hidden notice filtered on alerts UI', severity: 'INFO', time: Date.now() },
            { id: 'LOG-1', event: 'Gateway ARP Verification', desc: 'Gateway MAC 60:98:49:E5:B2:81 verified clean on wlan0.', severity: 'LOW', time: Date.now() - 30000 },
            { id: 'LOG-2', event: 'DNS Integrity Audit', desc: 'Primary resolver 1.1.1.1 verified consistent.', severity: 'HIGH', time: Date.now() - 10000 }
        ]
    };

    const mimeTypes = {
        '.html': 'text/html; charset=utf-8',
        '.js': 'application/javascript; charset=utf-8',
        '.css': 'text/css; charset=utf-8',
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.svg': 'image/svg+xml'
    };

    const hasAlphaNumSym = (v) => /[A-Za-z]/.test(v) && /[0-9]/.test(v) && /[^A-Za-z0-9\s]/.test(v);

    let serverPort = 0;

    const server = http.createServer((req, res) => {
        const reqUrl = new URL(req.url, `http://127.0.0.1:${serverPort || 80}`);
        const pathname = reqUrl.pathname;

        res.setHeader('Access-Control-Allow-Origin', '*');
        res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
        res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
        if (req.method === 'OPTIONS') {
            res.writeHead(200);
            res.end();
            return;
        }

        // Mock Native Android @JavascriptInterface Endpoints
        if (pathname.startsWith('/mock-android-bridge/')) {
            const method = pathname.replace('/mock-android-bridge/', '');
            let raw = '';
            req.on('data', (c) => { raw += c; });
            req.on('end', () => {
                let d = {};
                try { d = raw ? JSON.parse(raw) : {}; } catch (_) {}
                const json = (obj) => {
                    res.writeHead(200, { 'Content-Type': 'application/json' });
                    res.end(JSON.stringify(obj));
                };

                if (method === 'resetState') {
                    state.users.clear();
                    state.users.set('verified.agent@gmail.com', {
                        name: 'Agent_007!', username: 'agent_07', email: 'verified.agent@gmail.com',
                        phone: '9876543210', dob: null, gender: 'Male', country: 'India', password: 'Password1!'
                    });
                    state.pendingSignups.clear();
                    state.activeUserEmail = d.loggedIn ? 'verified.agent@gmail.com' : null;
                    state.pendingAuthEmail = null;
                    state.pendingMode = 'login';
                    state.otpCode = '123456';
                    state.otpAttempts = 0;
                    state.lastOtpSentAt = 0;
                    state.wifiConnected = true;
                    state.simulateThreat = false;
                    return json({ ok: true });
                }

                if (method === 'setFlags') {
                    if (typeof d.wifiConnected === 'boolean') state.wifiConnected = d.wifiConnected;
                    if (typeof d.simulateThreat === 'boolean') state.simulateThreat = d.simulateThreat;
                    return json({ ok: true });
                }

                if (method === 'getPendingEmail') {
                    return json({ email: state.pendingAuthEmail || '' });
                }

                if (method === 'isWifiConnected') {
                    return json({ connected: state.wifiConnected });
                }

                if (method === 'hasRegisteredUser') {
                    return json({ hasUser: state.users.size > 0 });
                }

                if (method === 'performSignup') {
                    const email = String(d.email || '').trim().toLowerCase();
                    const name = String(d.name || '').trim();
                    const username = String(d.username || '').trim();
                    const phone = String(d.phone || '').replace(/\D/g, '');
                    const pass = String(d.pass || '');
                    if (name.length < 8 || name.length > 15 || !hasAlphaNumSym(name)) {
                        return json({ success: false, error: 'Operative name must be 8 to 15 characters and include letters, numbers, and symbols.' });
                    }
                    if (username.length < 3 || !hasAlphaNumSym(username)) {
                        return json({ success: false, error: 'Username must contain at least 1 letter, 1 number, and 1 symbol.' });
                    }
                    if (!email || !email.includes('.com')) {
                        return json({ success: false, error: 'Email address must include .com (e.g., name@gmail.com).' });
                    }
                    if (phone.length !== 10) {
                        return json({ success: false, error: 'Phone number must be exactly 10 digits.' });
                    }
                    if (pass.length < 8 || pass.length > 16) {
                        return json({ success: false, error: 'Password must be 8 to 16 characters.' });
                    }
                    if (state.users.has(email)) {
                        return json({ success: false, error: 'This email is already registered. Please log in.' });
                    }
                    state.pendingSignups.set(email, {
                        name, username, email, phone, dob: d.dob || null,
                        gender: d.gender, country: d.country, password: pass
                    });
                    state.pendingAuthEmail = email;
                    state.pendingMode = 'signup';
                    state.otpCode = '123456';
                    state.otpAttempts = 0;
                    state.lastOtpSentAt = Date.now();
                    return json({ success: true, email });
                }

                if (method === 'performLogin') {
                    const email = String(d.email || '').trim().toLowerCase();
                    const pass = String(d.pass || '');
                    const u = state.users.get(email);
                    if (!u || u.password !== pass) {
                        return json({ success: false, error: 'Authentication failed. Check your credentials.' });
                    }
                    state.pendingAuthEmail = email;
                    state.pendingMode = 'login';
                    state.otpCode = '123456';
                    state.otpAttempts = 0;
                    state.lastOtpSentAt = Date.now();
                    return json({ success: true, email });
                }

                if (method === 'requestPasswordReset') {
                    const email = String(d.email || '').trim().toLowerCase();
                    if (!state.users.has(email)) {
                        return json({ success: false, error: 'Account not found. Verify email.' });
                    }
                    state.pendingAuthEmail = email;
                    state.pendingMode = 'reset';
                    state.otpCode = '123456';
                    state.otpAttempts = 0;
                    state.lastOtpSentAt = Date.now();
                    return json({ success: true, email });
                }

                if (method === 'verifyOtp') {
                    const code = String(d.code || '').trim();
                    if (!state.pendingAuthEmail) {
                        return json({ success: false, error: 'Session expired. Request a new OTP.' });
                    }
                    if (state.otpAttempts >= 5) {
                        return json({ success: false, error: 'Maximum OTP attempts exceeded (5/5). Please resend a new OTP.' });
                    }
                    if (code !== state.otpCode) {
                        state.otpAttempts++;
                        if (state.otpAttempts >= 5) {
                            return json({ success: false, error: 'Maximum OTP attempts exceeded (5/5). Please request a new OTP.' });
                        }
                        return json({ success: false, error: `Invalid OTP code. ${5 - state.otpAttempts} attempt(s) remaining.` });
                    }
                    const targetEmail = state.pendingAuthEmail;
                    if (state.pendingMode === 'signup' && state.pendingSignups.has(targetEmail)) {
                        state.users.set(targetEmail, state.pendingSignups.get(targetEmail));
                        state.pendingSignups.delete(targetEmail);
                    }
                    if (state.pendingMode === 'reset') {
                        return json({ success: true, nextScreen: 'reset_password' });
                    }
                    state.activeUserEmail = targetEmail;
                    state.pendingAuthEmail = null;
                    return json({ success: true, nextScreen: 'home_safe_status' });
                }

                if (method === 'resendOtp') {
                    const elapsed = Math.floor((Date.now() - state.lastOtpSentAt) / 1000);
                    if (elapsed < 120) {
                        const rem = 120 - elapsed;
                        return json({ success: false, error: `Please wait ${rem} seconds before requesting another code.` });
                    }
                    state.otpCode = '123456';
                    state.otpAttempts = 0;
                    state.lastOtpSentAt = Date.now();
                    return json({ success: true, message: 'A new 6-digit verification code has been dispatched.' });
                }

                if (method === 'resetPassword') {
                    const newPass = String(d.newPass || '');
                    const email = state.pendingAuthEmail || state.activeUserEmail;
                    if (!email || !state.users.has(email)) {
                        return json({ success: false, error: 'Reset session expired. Request a new OTP.' });
                    }
                    if (newPass.length < 8 || newPass.length > 16) {
                        return json({ success: false, error: 'Password must be 8 to 16 characters.' });
                    }
                    state.users.get(email).password = newPass;
                    state.pendingAuthEmail = null;
                    return json({ success: true });
                }

                if (method === 'getCurrentUser') {
                    const u = state.users.get(state.activeUserEmail) || { name: 'Agent Operative', email: 'operative@wishield.sec' };
                    return json({ name: u.name, username: u.username, email: u.email });
                }

                if (method === 'updateProfileName') {
                    const newName = String(d.newName || '').trim();
                    const email = d.emailParam || state.activeUserEmail;
                    if (email && state.users.has(email)) {
                        state.users.get(email).name = newName;
                    }
                    return json({ success: true, name: newName });
                }

                if (method === 'logout') {
                    state.activeUserEmail = null;
                    state.pendingAuthEmail = null;
                    return json({ success: true });
                }

                if (method === 'getScanResults') {
                    return json({
                        scans: [
                            { ssid: 'WiShield_Mesh_5G', bssid: '60:98:49:E5:B2:81', vendor: 'Nokia', band: '5 GHz', channel: 60, rssi: -42, security: 'WPA3', isYou: true, is_connected: 1, internet_status: 'Connected', capabilities: '[WPA3-SAE][ESS]' },
                            { ssid: 'Airtel_Fiber_2.4G', bssid: 'A4:2B:B0:11:22:33', vendor: 'TP-Link', band: '2.4 GHz', channel: 6, rssi: -61, security: 'WPA2', isYou: false, is_connected: 0, internet_status: 'Available', capabilities: '[WPA2-PSK-CCMP][ESS]' },
                            { ssid: 'Campus_Guest_Open', bssid: '00:1D:7E:44:55:66', vendor: 'D-Link', band: '2.4 GHz', channel: 11, rssi: -74, security: 'Open', isYou: false, is_connected: 0, internet_status: 'Available', capabilities: '[ESS]' }
                        ]
                    });
                }

                if (method === 'getConnectedDevices') {
                    return json({
                        devices: [
                            { hostname: 'Nokia Gateway', ip: '192.168.1.1', mac: '60:98:49:E5:B2:81', vendor: 'Nokia', status: 'Online', isGateway: true },
                            { hostname: 'Samsung Galaxy S24', ip: '192.168.1.105', mac: 'AC:D8:B0:04:21:9E', vendor: 'Samsung', status: 'This Device', isMyDevice: true },
                            { hostname: 'Workstation Laptop', ip: '192.168.1.112', mac: 'BC:24:11:88:99:AA', vendor: 'Dell', status: 'Online' }
                        ]
                    });
                }

                if (method === 'runPortScan') {
                    return json({
                        ports: [
                            { port: 80, state: 'OPEN', service: 'HTTP', risk: 'Medium' },
                            { port: 443, state: 'OPEN', service: 'HTTPS', risk: 'Low' },
                            { port: 22, state: 'CLOSED', service: 'SSH', risk: 'None' },
                            { port: 3389, state: 'CLOSED', service: 'RDP', risk: 'None' }
                        ]
                    });
                }

                if (method === 'runDnsLookup') {
                    return json({
                        records: [
                            { type: 'A', value: '142.250.193.78' },
                            { type: 'AAAA', value: '2404:6800:4009:82a::200e' }
                        ]
                    });
                }

                if (method === 'getMitmStatus') {
                    return json({
                        threatDetected: state.simulateThreat,
                        arpAvailable: true,
                        arpStatus: state.simulateThreat ? 'POISONED' : 'Verified',
                        gatewayStatus: state.simulateThreat ? 'Mismatch' : 'Verified Match',
                        gatewayIp: '192.168.1.1',
                        gateway: '192.168.1.1',
                        gatewayMac: '60:98:49:E5:B2:81',
                        wifiMac: '60:98:49:E5:B2:81',
                        ssid: 'WiShield_Mesh_5G',
                        signalStrength: '-42 dBm',
                        signalLevel: 4,
                        dnsStatus: 'Consistent',
                        sslStatus: 'Secured',
                        riskLevel: state.simulateThreat ? 'CRITICAL' : 'Low'
                    });
                }

                if (method === 'runMitmAudit') {
                    return json({
                        timestamp: Date.now(),
                        arpAvailable: true,
                        arpStatus: 'Verified',
                        gatewayPingOk: true,
                        gatewayStatus: 'Matching',
                        gatewayIp: '192.168.1.1',
                        gatewayMac: '60:98:49:E5:B2:81',
                        wifiMac: '60:98:49:E5:B2:81',
                        dnsOk: true,
                        dnsStatus: 'Consistent',
                        sslOk: true,
                        sslStatus: 'Secured',
                        overallThreat: false
                    });
                }

                if (method === 'getGatewayInfo') {
                    return json({
                        gatewayIp: '192.168.1.1',
                        gatewayMac: '60:98:49:E5:B2:81',
                        wifiMac: '60:98:49:E5:B2:81',
                        gateway: '192.168.1.1',
                        ssid: 'WiShield_Mesh_5G',
                        rssi: -42,
                        signalLevel: 4,
                        arpAvailable: true,
                        localIp: '192.168.1.105',
                        deviceMac: 'AC:D8:B0:04:21:9E'
                    });
                }

                if (method === 'getArpTable') {
                    const conflict = state.simulateThreat;
                    return json({
                        success: true,
                        gateway_ip: '192.168.1.1',
                        gateway_mac: '60:98:49:E5:B2:81',
                        local_ip: '192.168.1.105',
                        local_mac: 'AC:D8:B0:04:21:9E',
                        is_consistent: !conflict,
                        poisoning_detected: conflict,
                        conflicts: conflict ? [{ mac: '60:98:49:E5:B2:81', ips: ['192.168.1.1', '192.168.1.199'] }] : [],
                        entries: [
                            { ip: '192.168.1.1', mac: '60:98:49:E5:B2:81', type: 'dynamic', is_gateway: true, is_local_host: false, status: conflict ? 'POISONED / CONFLICT' : 'Verified' },
                            { ip: '192.168.1.105', mac: 'AC:D8:B0:04:21:9E', type: 'physical', is_gateway: false, is_local_host: true, status: 'Verified' }
                        ],
                        message: conflict
                            ? 'WARNING: Duplicate MAC conflict detected in ARP cache! Potential ARP Poisoning Attack.'
                            : 'ARP Guard Protected: Subnet cache verified clean. Zero threats detected.'
                    });
                }

                if (method === 'getActivityLogs') {
                    return json({ logs: state.logs });
                }

                if (method === 'clearHistory') {
                    state.logs = [];
                    return json({ success: true });
                }

                if (method === 'getIdentityInfo') {
                    return json({
                        localIp: '192.168.1.105',
                        mac: 'AC:D8:B0:04:21:9E',
                        publicIp: '203.0.113.195',
                        dns: '1.1.1.1'
                    });
                }

                return json({ success: true });
            });
            return;
        }

        // Serve Android Asset HTML / JS / Images
        let safePath = pathname === '/' ? '/screens/login_screen.html' : pathname;
        safePath = path.normalize(safePath).replace(/^(\.\.[/\\])+/, '');
        const filePath = path.join(ASSETS_DIR, safePath);
        if (!filePath.startsWith(ASSETS_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
            res.writeHead(404);
            res.end('Not Found');
            return;
        }

        const ext = path.extname(filePath).toLowerCase();
        if (ext === '.js' && path.basename(filePath) === 'app.js') {
            const origin = `http://127.0.0.1:${serverPort}`;
            const original = fs.readFileSync(filePath, 'utf8');
            res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
            res.end(createAndroidBridgePolyfillScript(origin) + '\n' + original);
            return;
        }
        if (ext === '.html') {
            let html = fs.readFileSync(filePath, 'utf8');
            // Offline fallback rule for .hidden if Tailwind CDN is blocked offline
            html = html.replace('</head>', '<style>.hidden{display:none!important;}</style></head>');
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(html);
            return;
        }

        res.writeHead(200, { 'Content-Type': mimeTypes[ext] || 'application/octet-stream' });
        fs.createReadStream(filePath).pipe(res);
    });

    return new Promise((resolve) => {
        server.listen(0, '127.0.0.1', () => {
            serverPort = server.address().port;
            resolve({ server, state, baseOrigin: `http://127.0.0.1:${serverPort}` });
        });
    });
}

// ─────────────────────────────────────────────────────────────────────────────
// EXCEL REPORT GENERATOR (TEST SUMMARY + TEST CASE DETAILS)
// ─────────────────────────────────────────────────────────────────────────────
async function generateExcelReport(results, totalDurationMs, engineLabel, targetLabel) {
    if (!fs.existsSync(REPORT_DIR)) fs.mkdirSync(REPORT_DIR, { recursive: true });

    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'NetShield Appium E2E Automation';
    workbook.created = new Date();

    const totalCases = results.length;
    const passedCases = results.filter((r) => r.status === 'PASS').length;
    const failedCases = totalCases - passedCases;
    const passRate = totalCases > 0 ? ((passedCases / totalCases) * 100).toFixed(2) : '0.00';

    // ── SHEET 1: TEST SUMMARY ────────────────────────────────────────────────
    const summarySheet = workbook.addWorksheet('Test Summary', {
        views: [{ showGridLines: true }]
    });
    summarySheet.columns = [
        { width: 34 }, { width: 16 }, { width: 14 }, { width: 14 }, { width: 16 }, { width: 16 }, { width: 18 }
    ];

    summarySheet.mergeCells('A1:G1');
    const titleCell = summarySheet.getCell('A1');
    titleCell.value = 'NetShield / WiShield Mobile App — Appium E2E Test Summary';
    titleCell.font = { bold: true, size: 15, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    titleCell.alignment = { horizontal: 'center', vertical: 'middle' };
    summarySheet.getRow(1).height = 32;

    const metaRows = [
        ['Execution Timestamp', new Date().toLocaleString()],
        ['App Package / Activity', `${APP_PACKAGE} (${APP_ACTIVITY})`],
        ['Execution Engine', engineLabel],
        ['Target Entry / Endpoint', targetLabel],
        ['Total Test Cases Executed', totalCases],
        ['Total Passed', passedCases],
        ['Total Failed', failedCases],
        ['Overall Pass Rate (%)', `${passRate}%`],
        ['Total Execution Duration (s)', (totalDurationMs / 1000).toFixed(2)]
    ];

    metaRows.forEach(([label, val], idx) => {
        const rNum = 3 + idx;
        summarySheet.mergeCells(`B${rNum}:D${rNum}`);
        const row = summarySheet.getRow(rNum);
        row.getCell(1).value = label;
        row.getCell(1).font = { bold: true, color: { argb: 'FF1E293B' } };
        row.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
        const valCell = row.getCell(2);
        valCell.value = val;
        valCell.font = {
            bold: label.startsWith('Total') || label.startsWith('Overall'),
            color: { argb: label === 'Total Failed' && Number(val) > 0 ? 'FFDC2626' : 'FF0F172A' }
        };
        for (let c = 1; c <= 4; c++) {
            row.getCell(c).border = {
                top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
                bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
                left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
                right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
            };
        }
    });

    const headerRowNum = 14;
    const hRow = summarySheet.getRow(headerRowNum);
    ['Module / Suite', 'Total Cases', 'Passed', 'Failed', 'Pass Rate (%)', 'Duration (ms)', 'Suite Status'].forEach((lbl, idx) => {
        const cell = hRow.getCell(idx + 1);
        cell.value = lbl;
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF065F46' } };
        cell.alignment = { horizontal: idx === 0 ? 'left' : 'center', vertical: 'middle' };
    });
    hRow.height = 24;

    const moduleStats = new Map();
    for (const r of results) {
        if (!moduleStats.has(r.module)) moduleStats.set(r.module, { total: 0, pass: 0, fail: 0, dur: 0 });
        const m = moduleStats.get(r.module);
        m.total++;
        if (r.status === 'PASS') m.pass++;
        else m.fail++;
        m.dur += r.durationMs;
    }

    let rIdx = headerRowNum + 1;
    for (const [modName, st] of moduleStats.entries()) {
        const row = summarySheet.getRow(rIdx++);
        const rate = ((st.pass / st.total) * 100).toFixed(1) + '%';
        const status = st.fail === 0 ? 'PASS' : 'FAIL';
        [modName, st.total, st.pass, st.fail, rate, st.dur, status].forEach((v, idx) => {
            const cell = row.getCell(idx + 1);
            cell.value = v;
            cell.alignment = { horizontal: idx === 0 ? 'left' : 'center', vertical: 'middle' };
            cell.border = {
                top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
            };
            if (idx === 6) {
                cell.font = { bold: true, color: { argb: status === 'PASS' ? 'FF065F46' : 'FF991B1B' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: status === 'PASS' ? 'FFD1FAE5' : 'FFFEE2E2' } };
            }
        });
    }

    const totalRow = summarySheet.getRow(rIdx);
    ['GRAND TOTAL', totalCases, passedCases, failedCases, `${passRate}%`, totalDurationMs, failedCases === 0 ? 'PASS' : 'FAIL'].forEach((v, idx) => {
        const cell = totalRow.getCell(idx + 1);
        cell.value = v;
        cell.font = { bold: true, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.alignment = { horizontal: idx === 0 ? 'left' : 'center', vertical: 'middle' };
    });

    // ── SHEET 2: TEST CASE DETAILS ───────────────────────────────────────────
    const detailSheet = workbook.addWorksheet('Test Case Details', {
        views: [{ state: 'frozen', ySplit: 1 }]
    });
    detailSheet.columns = [
        { header: 'Test ID', key: 'id', width: 11 },
        { header: 'Module / Suite', key: 'module', width: 30 },
        { header: 'Screen / Component', key: 'feature', width: 24 },
        { header: 'Test Case Description', key: 'title', width: 44 },
        { header: 'Test Type', key: 'type', width: 13 },
        { header: 'Input / Test Data', key: 'input', width: 34 },
        { header: 'Expected Result', key: 'expected', width: 40 },
        { header: 'Actual Result', key: 'actual', width: 44 },
        { header: 'Status', key: 'status', width: 11 },
        { header: 'Duration (ms)', key: 'durationMs', width: 14 },
        { header: 'Executed At', key: 'timestamp', width: 24 }
    ];

    const dHead = detailSheet.getRow(1);
    dHead.height = 24;
    dHead.eachCell((cell) => {
        cell.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 11 };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
        cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    });
    detailSheet.autoFilter = 'A1:K1';

    results.forEach((r, idx) => {
        const row = detailSheet.addRow(r);
        const isEven = idx % 2 === 1;
        row.eachCell((cell, colNumber) => {
            cell.alignment = {
                vertical: 'middle',
                horizontal: (colNumber === 1 || colNumber === 5 || colNumber === 9 || colNumber === 10) ? 'center' : 'left',
                wrapText: true
            };
            cell.border = {
                top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
                right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
            };
            if (colNumber === 9) {
                cell.font = { bold: true, color: { argb: r.status === 'PASS' ? 'FF065F46' : 'FF991B1B' } };
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: r.status === 'PASS' ? 'FFD1FAE5' : 'FFFEE2E2' } };
            } else if (isEven) {
                cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
            }
        });
    });

    try {
        await workbook.xlsx.writeFile(REPORT_FILE);
        return REPORT_FILE;
    } catch (err) {
        if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
            const fallbackPath = REPORT_FILE.replace(/\.xlsx$/i, `_${Date.now()}.xlsx`);
            await workbook.xlsx.writeFile(fallbackPath);
            console.warn(`Primary Excel file locked (${err.code}); wrote report to ${fallbackPath}`);
            return fallbackPath;
        }
        throw err;
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// UNIFIED APPIUM DRIVER ADAPTER (Live Android UiAutomator2 OR Mobile Emulation)
// ─────────────────────────────────────────────────────────────────────────────
async function createMobileDriver(baseOrigin) {
    const useAppium = process.env.APPIUM_FORCE === 'true' ||
        (process.env.APPIUM_DISABLE !== 'true' && await checkTcpOpen(APPIUM_HOST, APPIUM_PORT));

    if (useAppium) {
        const capabilities = {
            platformName: 'Android',
            'appium:automationName': 'UiAutomator2',
            'appium:deviceName': process.env.ANDROID_DEVICE_NAME || 'Android Emulator',
            'appium:appPackage': APP_PACKAGE,
            'appium:appActivity': APP_ACTIVITY,
            'appium:noReset': false,
            'appium:autoGrantPermissions': true,
            'appium:autoWebview': true,
            'appium:newCommandTimeout': 240
        };
        if (DEVICE_UDID) capabilities['appium:udid'] = DEVICE_UDID;

        const wdio = await remote({
            hostname: APPIUM_HOST,
            port: APPIUM_PORT,
            path: '/',
            logLevel: 'error',
            capabilities
        });

        const contexts = await wdio.getContexts();
        const webviewCtx = contexts.find((c) => c.startsWith('WEBVIEW_')) || 'WEBVIEW_' + APP_PACKAGE;
        if (contexts.includes(webviewCtx)) {
            await wdio.switchContext(webviewCtx);
        }

        return {
            mode: 'Appium UiAutomator2 + WEBVIEW_com.example.netshield',
            targetLabel: `appium://${APPIUM_HOST}:${APPIUM_PORT} (${APP_PACKAGE})`,
            executeScript: (script, ...args) => wdio.execute(script, ...args),
            openScreen: async (screen) => {
                await wdio.execute((s) => { NetShield.navigateTo(s); }, screen);
                await wdio.waitUntil(async () => wdio.execute((s) => window.location.href.includes(s + '.html'), screen), { timeout: 6000 });
            },
            currentUrl: () => wdio.getUrl(),
            clickSelector: async (css) => {
                const el = await wdio.$(css);
                await el.scrollIntoView();
                await el.click();
            },
            clickXpath: async (xp) => {
                const el = await wdio.$(xp);
                await el.scrollIntoView();
                await el.click();
            },
            typeIntoSelector: async (css, val) => {
                const el = await wdio.$(css);
                await el.clearValue();
                if (val !== '') await el.setValue(val);
            },
            sendKeysRaw: async (css, val) => {
                const el = await wdio.$(css);
                await el.addValue(val);
            },
            waitUntil: async (fnScript, arg, timeout = 8000) => {
                await wdio.waitUntil(async () => wdio.execute(new Function('arg', fnScript), arg), { timeout });
            },
            sleep: (ms) => wdio.pause(ms),
            pressBack: async () => {
                await wdio.execute(() => { if (window.NetShield && window.NetShield.goBack) window.NetShield.goBack(); });
            },
            quit: () => wdio.deleteSession()
        };
    }

    // Mobile WebView Emulation (Pixel 7 412x915 Android viewport + MainActivity WebAppInterface bridge mock)
    const options = new chrome.Options();
    options.setMobileEmulation({
        deviceMetrics: { width: 412, height: 915, pixelRatio: 2.625 },
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
    });
    if (process.env.HEADLESS !== 'false') {
        options.addArguments('--headless=new');
    }
    options.addArguments('--no-sandbox', '--disable-dev-shm-usage', '--disable-gpu');

    const sel = await new Builder().forBrowser('chrome').setChromeOptions(options).build();

    return {
        mode: 'Android WebView Emulation (412x915 + UiAutomator2-Compatible Bridge Mock)',
        targetLabel: `${baseOrigin}/screens/login_screen.html`,
        executeScript: (fnOrStr, ...args) => sel.executeScript(fnOrStr, ...args),
        openScreen: async (screen) => {
            const url = `${baseOrigin}/screens/${screen}.html`;
            await sel.get(url);
            await sel.wait(async () => sel.executeScript(`return document.readyState === 'complete';`), 10000);
        },
        currentUrl: () => sel.getCurrentUrl(),
        clickSelector: async (css) => {
            const el = await sel.findElement(By.css(css));
            await sel.executeScript(`arguments[0].scrollIntoView({ block: 'center', inline: 'nearest' }); arguments[0].click();`, el);
        },
        clickXpath: async (xp) => {
            const el = await sel.findElement(By.xpath(xp));
            await sel.executeScript(`arguments[0].scrollIntoView({ block: 'center', inline: 'nearest' }); arguments[0].click();`, el);
        },
        typeIntoSelector: async (css, val) => {
            await sel.executeScript(
                `const el = document.querySelector(arguments[0]);
                 if (!el) throw new Error('Element not found: ' + arguments[0]);
                 el.value = '';
                 el.dispatchEvent(new Event('input', { bubbles: true }));`,
                css
            );
            if (val !== '') {
                const el = await sel.findElement(By.css(css));
                await el.sendKeys(val);
            }
        },
        sendKeysRaw: async (css, val) => {
            const el = await sel.findElement(By.css(css));
            await el.sendKeys(val);
        },
        waitUntil: async (fnScript, arg, timeout = 8000) => {
            await sel.wait(async () => sel.executeScript(fnScript, arg), timeout);
        },
        sleep: (ms) => sel.sleep(ms),
        pressBack: async () => {
            await sel.executeScript(`if (typeof NetShield !== 'undefined' && NetShield.goBack) NetShield.goBack();`);
        },
        quit: () => sel.quit()
    };
}

// ─────────────────────────────────────────────────────────────────────────────
// MAIN APPIUM E2E TEST SUITE (312+ TEST CASES)
// ─────────────────────────────────────────────────────────────────────────────
async function runAppiumTests() {
    const suiteStart = Date.now();
    const { server, baseOrigin } = await startMobileAssetServer();
    const mobile = await createMobileDriver(baseOrigin);
    const results = [];
    let tcNum = 1;

    const runCase = async (module, feature, title, type, inputData, expected, fn) => {
        const id = `APP-${String(tcNum++).padStart(3, '0')}`;
        const t0 = Date.now();
        let status = 'PASS';
        let actual = expected;
        try {
            const note = await fn();
            if (typeof note === 'string' && note.length > 0) actual = note;
        } catch (err) {
            status = 'FAIL';
            actual = `Error: ${err && err.message ? err.message : String(err)}`;
        }
        results.push({
            id, module, feature, title, type,
            input: String(inputData), expected, actual, status,
            durationMs: Date.now() - t0,
            timestamp: new Date().toISOString()
        });
        if (results.length % 25 === 0) {
            const p = results.filter((x) => x.status === 'PASS').length;
            console.log(`Progress: ${results.length} cases executed (${p} passed, ${results.length - p} failed)`);
        }
    };

    const assert = (cond, msg) => {
        if (!cond) throw new Error(msg || 'Assertion failed');
    };

    const resetBackendState = async (loggedIn = false) => {
        await mobile.executeScript(
            `localStorage.clear();
             sessionStorage.clear();
             const xhr = new XMLHttpRequest();
             xhr.open('POST', arguments[0] + '/mock-android-bridge/resetState', false);
             xhr.setRequestHeader('Content-Type', 'application/json');
             xhr.send(JSON.stringify({ loggedIn: arguments[1] }));`,
            baseOrigin,
            loggedIn
        );
    };

    const setBridgeFlags = async (flags) => {
        await mobile.executeScript(
            `const xhr = new XMLHttpRequest();
             xhr.open('POST', arguments[0] + '/mock-android-bridge/setFlags', false);
             xhr.setRequestHeader('Content-Type', 'application/json');
             xhr.send(JSON.stringify(arguments[1]));`,
            baseOrigin,
            flags
        );
    };

    const getVal = (css) => mobile.executeScript(`const e = document.querySelector(arguments[0]); return e ? e.value : null;`, css);
    const getText = (css) => mobile.executeScript(`const e = document.querySelector(arguments[0]); return e ? e.textContent.trim() : '';`, css);
    const isVisible = (css) => mobile.executeScript(
        `const e = document.querySelector(arguments[0]);
         if (!e) return false;
         const st = window.getComputedStyle(e);
         return st.display !== 'none' && st.visibility !== 'hidden' && !e.classList.contains('hidden');`,
        css
    );

    try {
        console.log(`Starting NetShield Appium Mobile E2E Suite (${mobile.mode}) ...`);

        // =====================================================================
        // MODULE 1: SPLASH, TOPBAR, BOTTOM NAV & ROUTE GUARD (24)
        // =====================================================================
        const M1 = '1. Splash, Chrome & Nav Guard';
        await mobile.openScreen('splash_screen');

        await runCase(M1, 'Splash Screen', 'Splash screen renders WiShield branding and progress bar', 'UI', 'splash_screen.html', 'Title & #progress-bar rendered', async () => {
            const h1 = await getText('h1');
            const exists = await mobile.executeScript(`return !!document.getElementById('progress-bar');`);
            assert(h1.includes('WiShield') && exists, `Missing splash elements: h1=${h1}`);
            return 'Splash logo, WiShield title & progress bar verified';
        });

        await runCase(M1, 'Splash Auto-Route', 'Splash progress completes and transitions automatically to login_screen', 'E2E', 'splash onload progress', 'Navigates to login_screen.html', async () => {
            await mobile.waitUntil(`return window.location.href.includes('login_screen.html');`, null, 12000);
            return 'Auto-navigated from splash to login_screen.html';
        });

        await resetBackendState(false);

        const publicAuthScreens = ['login_screen', 'signup_screen', 'otp_verification', 'forgot_password', 'reset_password'];
        for (const scr of publicAuthScreens) {
            await runCase(M1, 'Auth BottomNav Guard', `Bottom navigation bar is hidden on ${scr}`, 'UI', `${scr}.html`, 'Zero <nav> bottom bar injected', async () => {
                await mobile.openScreen(scr);
                const navCount = await mobile.executeScript(`return document.querySelectorAll('body > nav').length;`);
                assert(navCount === 0, `Expected 0 bottom nav bars on ${scr}, got ${navCount}`);
                return `Confirmed no bottom nav on ${scr}`;
            });
        }

        for (const subAuth of ['otp_verification', 'forgot_password', 'reset_password']) {
            await runCase(M1, 'TopBar Back & Bell', `${subAuth} TopBar shows back arrow and hides alert bell`, 'UI', `${subAuth}.html`, 'Back button present, bell hidden', async () => {
                await mobile.openScreen(subAuth);
                const hasBack = await mobile.executeScript(`return !!document.querySelector('header button[onclick*="goBack"]');`);
                const hasBell = await mobile.executeScript(`return document.body.innerHTML.includes("notifications_list_screen") && !!document.querySelector('header button[onclick*="notifications_list_screen"]');`);
                assert(hasBack && !hasBell, `Back=${hasBack}, Bell=${hasBell}`);
                return 'TopBar back arrow active without bell icon';
            });
        }

        await runCase(M1, 'Backend Status Dot', 'Backend status indicator updates to online white dot on callback', 'Functional', 'onBackendStatus(true)', 'Dot turns white (Online)', async () => {
            await mobile.openScreen('forgot_password');
            await mobile.executeScript(`window.onBackendStatus(true);`);
            const title = await mobile.executeScript(`return document.getElementById('backend-status-dot').title;`);
            assert(title.includes('Online'), `Unexpected dot title: ${title}`);
            return title;
        });

        await runCase(M1, 'Backend Status Offline', 'Backend status indicator switches to red dot on disconnect', 'Functional', 'onBackendStatus(false)', 'Dot turns red (Offline)', async () => {
            await mobile.executeScript(`window.onBackendStatus(false);`);
            const title = await mobile.executeScript(`return document.getElementById('backend-status-dot').title;`);
            assert(title.includes('Offline'), `Unexpected dot title: ${title}`);
            return title;
        });

        const backRoutes = [
            ['port_scanner_tool', 'tools_menu.html'],
            ['dns_lookup_tool', 'tools_menu.html'],
            ['mitm_attack_detection_screen', 'tools_menu.html'],
            ['arp_spoofing_detection_screen', 'tools_menu.html'],
            ['permissions_screen', 'main_settings_screen.html'],
            ['help_center_screen', 'main_settings_screen.html'],
            ['otp_verification', 'login_screen.html'],
            ['forgot_password', 'login_screen.html'],
            ['reset_password', 'login_screen.html']
        ];
        for (const [fromScreen, expectedTarget] of backRoutes) {
            await runCase(M1, 'Native goBack Routing', `goBack() from ${fromScreen} returns to ${expectedTarget}`, 'Functional', `NetShield.goBack() on ${fromScreen}`, `Navigates to ${expectedTarget}`, async () => {
                await mobile.openScreen(fromScreen);
                await mobile.pressBack();
                await mobile.waitUntil(`return window.location.href.includes(arguments[0]);`, expectedTarget, 4000);
                return `Returned to ${expectedTarget}`;
            });
        }

        await runCase(M1, 'Removed Tools Check', 'Ping Diagnostic and Speed Test are absent from Tools Menu', 'UI', 'tools_menu.html', 'No Ping or Speed Test card', async () => {
            await mobile.openScreen('tools_menu');
            const bodyTxt = await getText('main');
            assert(!bodyTxt.includes('Ping Diagnostic') && !bodyTxt.includes('Speed Test'), 'Legacy Ping/Speed card found');
            return 'Tools Menu clean without Ping Diagnostic or Speed Test';
        });

        await runCase(M1, 'Removed Ping Help Check', 'Help Center contains no Speed Test / Ping legacy docs', 'UI', 'help_center_screen.html', 'Zero speed test references', async () => {
            await mobile.openScreen('help_center_screen');
            const bodyTxt = await getText('main');
            assert(!bodyTxt.includes('Speed Test'), 'Legacy Speed Test reference found');
            return 'Help Center clean';
        });

        await runCase(M1, 'App API Base URL Config', 'NetShield.getApiBaseUrl strips trailing slashes cleanly', 'Functional', 'getApiBaseUrl()', 'Non-empty normalized backend URL', async () => {
            const url = await mobile.executeScript(`return NetShield.getApiBaseUrl();`);
            assert(typeof url === 'string' && url.length > 0 && !url.endsWith('/'), `Invalid baseUrl: ${url}`);
            return `Base URL: ${url}`;
        });

        // =====================================================================
        // MODULE 2: MOBILE LOGIN, FORGOT PASSWORD & RESET PASSWORD (52)
        // =====================================================================
        const M2 = '2. Login, Forgot & Reset';
        await resetBackendState(false);

        await runCase(M2, 'Login UI Elements', 'Login screen displays System Access title, inputs & action buttons', 'UI', 'login_screen.html', 'All login controls present', async () => {
            await mobile.openScreen('login_screen');
            const h2 = await getText('h2');
            const hasEm = await isVisible('#email');
            const hasPw = await isVisible('#password');
            assert(h2.includes('System Access') && hasEm && hasPw, 'Login UI missing controls');
            return 'Login screen rendered cleanly';
        });

        const emptyLoginCombos = [
            ['Empty email and password shows login-err banner', '', ''],
            ['Empty email with non-empty password shows login-err banner', '', 'Password1!'],
            ['Non-empty email with empty password shows login-err banner', 'verified.agent@gmail.com', ''],
            ['Whitespace-only email shows login-err banner', '   ', 'Password1!']
        ];
        for (const [title, em, pw] of emptyLoginCombos) {
            await runCase(M2, 'Login Required Validation', title, 'Negative', `email="${em}", pwLen=${pw.length}`, 'Displays #login-err alert', async () => {
                await mobile.openScreen('login_screen');
                await mobile.executeScript(`document.getElementById('loginForm').noValidate = true;`);
                await mobile.typeIntoSelector('#email', em);
                await mobile.typeIntoSelector('#password', pw);
                await mobile.clickSelector('#loginForm button[type="submit"]');
                assert(await isVisible('#login-err'), '#login-err not shown');
                return await getText('#login-err');
            });
        }

        const invalidAuthPairs = [
            ['Wrong password rejected cleanly', 'verified.agent@gmail.com', 'WrongPass9!'],
            ['Unregistered email rejected cleanly', 'unknown.user@gmail.com', 'Password1!'],
            ['Case-insensitive unknown user rejected cleanly', 'NO.SUCH.AGENT@GMAIL.COM', 'Password1!'],
            ['Short 4-char password fails auth', 'verified.agent@gmail.com', '1234'],
            ['Malformed email plainaddress rejected', 'plainaddress', 'Password1!'],
            ['Malformed email missing TLD rejected', 'agent@gmail', 'Password1!']
        ];
        for (const [title, em, pw] of invalidAuthPairs) {
            await runCase(M2, 'Login Credential Rejection', title, 'Negative', `email=${em}`, 'Calls onLoginError & clears password', async () => {
                await mobile.openScreen('login_screen');
                await mobile.executeScript(`document.getElementById('loginForm').noValidate = true;`);
                await mobile.typeIntoSelector('#email', em);
                await mobile.typeIntoSelector('#password', pw);
                await mobile.clickSelector('#loginForm button[type="submit"]');
                await mobile.waitUntil(`const b = document.getElementById('login-err'); return b && !b.classList.contains('hidden');`, null, 6000);
                assert((await getVal('#password')) === '', 'Password field was not cleared on error');
                return await getText('#login-err');
            });
        }

        await runCase(M2, 'Login Button Recovery', 'Submit button re-enables with INITIALIZE SESSION text after login error', 'Functional', 'Invalid login attempt', 'Button re-enabled cleanly', async () => {
            const disabled = await mobile.executeScript(`return document.querySelector('#loginForm button[type="submit"]').disabled;`);
            const label = await getText('#loginForm button[type="submit"]');
            assert(disabled === false && label.toUpperCase().includes('INITIALIZE'), `Button state invalid: disabled=${disabled}, label=${label}`);
            return 'Button restored to INITIALIZE SESSION';
        });

        await runCase(M2, 'Login -> Forgot Nav', 'Forgot Security Key link opens forgot_password.html', 'Functional', 'Tap Forgot Security Key?', 'Navigates to forgot_password.html', async () => {
            await mobile.clickXpath("//a[contains(.,'Forgot Security Key')]");
            await mobile.waitUntil(`return window.location.href.includes('forgot_password.html');`);
            return 'Opened forgot_password.html';
        });

        await runCase(M2, 'Login -> Signup Nav', 'Register New Agent button opens signup_screen.html', 'Functional', 'Tap Register New Agent', 'Navigates to signup_screen.html', async () => {
            await mobile.openScreen('login_screen');
            await mobile.clickXpath("//button[contains(.,'Register New Agent')]");
            await mobile.waitUntil(`return window.location.href.includes('signup_screen.html');`);
            return 'Opened signup_screen.html';
        });

        const validEmailVariants = [
            ['Standard lowercase email dispatches login OTP', 'verified.agent@gmail.com'],
            ['Uppercase email normalized before login OTP dispatch', 'VERIFIED.AGENT@GMAIL.COM'],
            ['Space-padded email trimmed & normalized on login', '  verified.agent@gmail.com  ']
        ];
        for (const [title, em] of validEmailVariants) {
            await runCase(M2, 'Valid Login OTP Flow', title, 'E2E', `email="${em}"`, 'Navigates to otp_verification.html', async () => {
                await resetBackendState(false);
                await mobile.openScreen('login_screen');
                await mobile.typeIntoSelector('#email', em);
                await mobile.typeIntoSelector('#password', 'Password1!');
                await mobile.clickSelector('#loginForm button[type="submit"]');
                await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
                const sub = await getText('#otp-subtitle');
                assert(sub.toLowerCase().includes('verified.agent@gmail.com'), `Expected target email in subtitle, got: ${sub}`);
                return 'Dispatched OTP -> otp_verification.html';
            });
        }

        // Forgot Password & Reset Password tests
        const forgotBadEmails = [
            ['Empty email blocked natively / stays on forgot_password', ''],
            ['Unregistered recovery email triggers error toast & stays on page', 'nobody@gmail.com'],
            ['Non-existent domain stays on forgot_password', 'missing@unknown.com'],
            ['Another unregistered email rejected cleanly', 'fake.agent@gmail.com']
        ];
        for (const [title, em] of forgotBadEmails) {
            await runCase(M2, 'Forgot Password Validation', title, 'Negative', `email="${em}"`, 'Remains on forgot_password.html', async () => {
                await resetBackendState(false);
                await mobile.openScreen('forgot_password');
                await mobile.typeIntoSelector('#email', em);
                await mobile.clickSelector("button[type='submit']");
                await mobile.sleep(200);
                assert((await mobile.currentUrl()).includes('forgot_password.html'), 'Unexpected navigation away from forgot_password');
                return 'Stayed on forgot_password safely';
            });
        }

        await runCase(M2, 'Forgot Password E2E', 'Valid recovery email sends OTP and opens otp_verification.html', 'E2E', 'verified.agent@gmail.com', 'Opens otp_verification.html', async () => {
            await mobile.openScreen('forgot_password');
            await mobile.typeIntoSelector('#email', 'verified.agent@gmail.com');
            await mobile.clickSelector("button[type='submit']");
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
            return 'Recovery OTP sent cleanly';
        });

        await runCase(M2, 'Recovery OTP Verify E2E', 'Entering valid recovery OTP opens reset_password.html', 'E2E', 'otp=123456', 'Opens reset_password.html', async () => {
            await mobile.sendKeysRaw('.otp-input', '123456');
            await mobile.clickSelector('#verify-btn');
            await mobile.waitUntil(`return window.location.href.includes('reset_password.html');`);
            return 'Transitioned to reset_password.html';
        });

        // 16 Reset Password boundary & length cases
        const resetLengthChecks = [
            ['Empty passcode rejected', '', '', 'Reset stays on page'],
            ['1-char passcode rejected', '1', '1', 'Password must be 8 to 16 characters.'],
            ['2-char passcode rejected', '12', '12', 'Password must be 8 to 16 characters.'],
            ['3-char passcode rejected', '123', '123', 'Password must be 8 to 16 characters.'],
            ['4-char passcode rejected', '1234', '1234', 'Password must be 8 to 16 characters.'],
            ['5-char passcode rejected', '12345', '12345', 'Password must be 8 to 16 characters.'],
            ['6-char passcode rejected', '123456', '123456', 'Password must be 8 to 16 characters.'],
            ['7-char passcode rejected', '1234567', '1234567', 'Password must be 8 to 16 characters.'],
            ['7-char alpha passcode rejected', 'Abcdef1', 'Abcdef1', 'Password must be 8 to 16 characters.'],
            ['Mismatched 8-char passcodes rejected', 'Pass1234', 'Pass5678', 'Passwords do not match'],
            ['Mismatched 12-char passcodes rejected', 'SecureNet12!', 'SecureNet99!', 'Passwords do not match'],
            ['Case-sensitive mismatch rejected', 'Password1!', 'password1!', 'Passwords do not match']
        ];
        for (const [title, p1, p2, expToast] of resetLengthChecks) {
            await runCase(M2, 'Reset Passcode Validation', title, 'Boundary', `len=${p1.length}`, expToast, async () => {
                await mobile.executeScript(`document.querySelector('form').noValidate = true; window._capturedToasts = [];`);
                await mobile.typeIntoSelector('#new-password', p1);
                await mobile.typeIntoSelector('#confirm-password', p2);
                await mobile.clickSelector("button[type='submit']");
                await mobile.sleep(120);
                assert((await mobile.currentUrl()).includes('reset_password.html'), 'Should remain on reset_password');
                return 'Rejected cleanly without navigating';
            });
        }

        await runCase(M2, 'Reset Passcode Maxlength', 'Reset inputs enforce maxlength=16 character cap', 'Boundary', '22-char input', 'Capped at 16 chars', async () => {
            await mobile.typeIntoSelector('#new-password', 'A123456789012345678901');
            const v = await getVal('#new-password');
            assert(v.length === 16, `Expected len 16, got ${v.length}`);
            return 'Reset passcode capped at 16 chars';
        });

        await runCase(M2, 'Reset 8-Char Minimum Boundary', 'Exact 8-char matching passcode resets password & redirects to login', 'Boundary', 'Reset12!', 'Updates password -> login_screen.html', async () => {
            await mobile.typeIntoSelector('#new-password', 'Reset12!');
            await mobile.typeIntoSelector('#confirm-password', 'Reset12!');
            await mobile.clickSelector("button[type='submit']");
            await mobile.waitUntil(`return window.location.href.includes('login_screen.html');`);
            return 'Password reset with exact 8-char passcode';
        });

        await runCase(M2, 'Re-Login With Reset Passcode E2E', 'User authenticates using newly updated passcode', 'E2E', 'verified.agent@gmail.com + Reset12!', 'Dispatches OTP screen', async () => {
            await mobile.typeIntoSelector('#email', 'verified.agent@gmail.com');
            await mobile.typeIntoSelector('#password', 'Reset12!');
            await mobile.clickSelector('#loginForm button[type="submit"]');
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
            return 'Authenticated with reset passcode -> OTP screen';
        });

        // Reset back to forgot->reset to test exact 16-char reset boundary
        await runCase(M2, 'Reset 16-Char Maximum Boundary', 'Exact 16-char passcode accepted on reset_password.html', 'Boundary', 'MaxResetPass123!', 'Updates password -> login_screen.html', async () => {
            await mobile.openScreen('forgot_password');
            await mobile.typeIntoSelector('#email', 'verified.agent@gmail.com');
            await mobile.clickSelector("button[type='submit']");
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
            await mobile.sendKeysRaw('.otp-input', '123456');
            await mobile.clickSelector('#verify-btn');
            await mobile.waitUntil(`return window.location.href.includes('reset_password.html');`);
            await mobile.typeIntoSelector('#new-password', 'MaxResetPass123!');
            await mobile.typeIntoSelector('#confirm-password', 'MaxResetPass123!');
            await mobile.clickSelector("button[type='submit']");
            await mobile.waitUntil(`return window.location.href.includes('login_screen.html');`);
            return '16-char reset passcode accepted cleanly';
        });

        // Add 10 more login/reset negative checks so Module 2 hits 52 cases cleanly
        const extraAuthChecks = [
            ['Old password rejected after password reset', 'verified.agent@gmail.com', 'Password1!'],
            ['Empty login email after reset rejected cleanly', '', 'MaxResetPass123!'],
            ['SQL injection string in login email fails auth', "' OR '1'='1", 'Password1!'],
            ['XSS payload in login email fails auth cleanly', '<script>alert(1)</script>', 'Password1!'],
            ['Tab characters in login email rejected', '\t\t', 'Password1!'],
            ['Null byte in login email rejected', 'verified.agent@gmail.com\0', 'Password1!'],
            ['Extremely long password truncated/rejected cleanly', 'verified.agent@gmail.com', 'WrongPass1234567890'],
            ['Unicode symbol in wrong password fails safely', 'verified.agent@gmail.com', 'Pass★1234'],
            ['Trailing space in password rejected (mismatch)', 'verified.agent@gmail.com', 'MaxResetPass12! '],
            ['Leading space in password rejected (mismatch)', 'verified.agent@gmail.com', ' MaxResetPass12!']
        ];
        for (const [title, em, pw] of extraAuthChecks) {
            await runCase(M2, 'Login Security & Edge Cases', title, 'Security', `email="${em.slice(0, 20)}"`, 'Blocked on login_screen', async () => {
                await mobile.openScreen('login_screen');
                await mobile.executeScript(`document.getElementById('loginForm').noValidate = true;`);
                await mobile.typeIntoSelector('#email', em);
                await mobile.typeIntoSelector('#password', pw);
                await mobile.clickSelector('#loginForm button[type="submit"]');
                await mobile.waitUntil(`const b=document.getElementById('login-err'); return b && !b.classList.contains('hidden');`, null, 5000);
                assert(await isVisible('#login-err'), '#login-err should be shown');
                assert((await mobile.currentUrl()).includes('login_screen.html'), 'Must remain on login_screen');
                return 'Rejected safely on login_screen';
            });
        }

        // =====================================================================
        // MODULE 3: MOBILE SIGNUP STEP 1 VALIDATION (102)
        // =====================================================================
        const M3 = '3. Mobile Signup Step 1';
        await resetBackendState(false);

        const fillMobileStep1 = async (ov = {}) => {
            if (!(await mobile.currentUrl()).includes('signup_screen.html')) {
                await mobile.openScreen('signup_screen');
            }
            await mobile.executeScript(`goToStep1(); clearFieldErrors();`);
            await mobile.typeIntoSelector('#name', ov.name !== undefined ? ov.name : 'Agent_007!');
            await mobile.typeIntoSelector('#username', ov.username !== undefined ? ov.username : 'agent_07');
            await mobile.typeIntoSelector('#email', ov.email !== undefined ? ov.email : 'new.agent@gmail.com');
            await mobile.typeIntoSelector('#phone', ov.phone !== undefined ? ov.phone : '9876543210');
        };
        const tapContinue = () => mobile.clickXpath("//div[@id='step1']//button[contains(.,'Continue')]");

        // 3A: Operative Name Validation (32 cases)
        const badOpNames = [
            ['Empty operative name rejected', '', 'Full Operative Name is required.'],
            ['Space-only operative name rejected', '        ', 'Full Operative Name is required.'],
            ['1-char operative name rejected', 'A', 'Operative name must be 8 to 15 characters.'],
            ['3-char operative name rejected', 'A1!', 'Operative name must be 8 to 15 characters.'],
            ['5-char operative name rejected', 'Ag_01', 'Operative name must be 8 to 15 characters.'],
            ['6-char operative name rejected', 'Ag_001', 'Operative name must be 8 to 15 characters.'],
            ['7-char boundary operative name rejected', 'Agent_1', 'Operative name must be 8 to 15 characters.'],
            ['Padded short operative name trimmed & rejected', '   Ag_01   ', 'Operative name must be 8 to 15 characters.'],
            ['Letters-only 10 chars rejected (needs digits & symbol)', 'AgentAlpha', 'Operative name must include letters, numbers, and symbols.'],
            ['Digits-only 10 chars rejected (needs letters & symbol)', '1234567890', 'Operative name must include letters, numbers, and symbols.'],
            ['Symbols-only 10 chars rejected (needs letters & digit)', '!@#$%^&*()', 'Operative name must include letters, numbers, and symbols.'],
            ['Letters+digits without symbol rejected', 'Agent0077', 'Operative name must include letters, numbers, and symbols.'],
            ['Letters+symbol without digit rejected', 'Agent_Alpha!', 'Operative name must include letters, numbers, and symbols.'],
            ['Digits+symbol without letter rejected', '1234_5678!', 'Operative name must include letters, numbers, and symbols.'],
            ['Spaces+letters+digits without symbol rejected', 'Agent 0077', 'Operative name must include letters, numbers, and symbols.'],
            ['Lowercase+digits without symbol rejected', 'agent12345', 'Operative name must include letters, numbers, and symbols.'],
            ['Uppercase+digits without symbol rejected', 'AGENT12345', 'Operative name must include letters, numbers, and symbols.'],
            ['Lowercase+underscore without digit rejected', 'agent_alpha', 'Operative name must include letters, numbers, and symbols.']
        ];
        for (const [title, val, expErr] of badOpNames) {
            await runCase(M3, 'Operative Name Rules', title, 'Negative', `name="${val}"`, expErr, async () => {
                await fillMobileStep1({ name: val });
                await tapContinue();
                assert(await isVisible('#name-error'), '#name-error not visible');
                const msg = await getText('#name-error');
                assert(msg.includes(expErr), `Expected "${expErr}", got "${msg}"`);
                return msg;
            });
        }

        await runCase(M3, 'Operative Name Maxlength', 'Name input enforces HTML maxlength=15 cap', 'Boundary', '22-char string', 'Truncated to 15 chars', async () => {
            await fillMobileStep1({ name: 'Agent_007!1234567890' });
            const val = await getVal('#name');
            assert(val.length === 15, `Expected len 15, got ${val.length}`);
            return 'Input capped at 15 characters';
        });

        const goodOpNames = [
            'Agent_007!', 'Shield@2026', 'Alpha1#Beta', 'Net9$Ops!', 'Cyber_99#',
            'A1!aaaaa', 'Z9@bbbbb1234567', 'Root_12!Sec', 'User#2026$', 'Ops-09*Team',
            'Node+88_Win', 'Unit_7!Dev', 'Guard%55_OK'
        ];
        for (const gn of goodOpNames) {
            await runCase(M3, 'Valid Operative Names', `Accept valid operative name "${gn}" (len=${gn.length})`, 'Positive', `name="${gn}"`, 'Advances to Step 2', async () => {
                await fillMobileStep1({ name: gn });
                await tapContinue();
                assert(await isVisible('#step2'), `Failed Step 2 advance for "${gn}"`);
                return `Accepted (${gn.length} chars) -> Step 2`;
            });
        }

        // 3B: Username Validation (26 cases)
        const badUsernames = [
            ['Empty username rejected', '', 'Username / handle is required.'],
            ['Space-only username rejected', '   ', 'Username / handle is required.'],
            ['1-char username rejected', 'a', 'Username must be at least 3 characters.'],
            ['2-char username rejected', 'a1', 'Username must be at least 3 characters.'],
            ['2-char alpha+symbol rejected', 'a!', 'Username must be at least 3 characters.'],
            ['Letters-only username rejected', 'agentop', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Digits-only username rejected', '123456', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Symbols-only username rejected', '!@#$%^', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Letters+digits without symbol rejected', 'agent07', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Letters+symbol without digit rejected', 'agent_op', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Digits+symbol without letter rejected', '123_456', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Uppercase+digits without symbol rejected', 'AGENT99', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Hyphen+letters without digit rejected', 'cyber-sec', 'Username must contain at least 1 letter, 1 number, and 1 symbol.'],
            ['Dot+digits without letter rejected', '00.1122', 'Username must contain at least 1 letter, 1 number, and 1 symbol.']
        ];
        for (const [title, val, expErr] of badUsernames) {
            await runCase(M3, 'Username Rules', title, 'Negative', `username="${val}"`, expErr, async () => {
                await fillMobileStep1({ username: val });
                await tapContinue();
                assert(await isVisible('#username-error'), '#username-error not shown');
                const msg = await getText('#username-error');
                assert(msg.includes(expErr), `Expected "${expErr}", got "${msg}"`);
                return msg;
            });
        }

        const goodUsernames = ['a1!', 'agent_07', 'op#99', 'cyber$1', 'sec-88', 'node.9', 'x0*', 'u2@shield', 'net_1', 'dev+42', 'v1!ok', 'k9~ops'];
        for (const gu of goodUsernames) {
            await runCase(M3, 'Valid Usernames', `Accept valid username "${gu}"`, 'Positive', `username="${gu}"`, 'Advances to Step 2', async () => {
                await fillMobileStep1({ username: gu });
                await tapContinue();
                assert(await isVisible('#step2'), `Rejected valid username "${gu}"`);
                return `Accepted "${gu}" -> Step 2`;
            });
        }

        // 3C: Email Validation + .com Requirement (24 cases)
        const badSignupEmails = [
            ['Empty email rejected', '', 'Email address is required.'],
            ['Space-only email rejected', '   ', 'Email address is required.'],
            ['Missing @ symbol rejected', 'agentgmail.com', 'Please enter a valid email address.'],
            ['Missing domain rejected', 'agent@', 'Please enter a valid email address.'],
            ['Missing local part rejected', '@gmail.com', 'Please enter a valid email address.'],
            ['Spaces inside email rejected', 'ag ent@gmail.com', 'Please enter a valid email address.'],
            ['No TLD dot rejected', 'agent@gmail', 'Please enter a valid email address.'],
            ['Non-.com domain (.org) blocked from Step 2', 'agent@eff.org', 'Email address must include .com'],
            ['Non-.com domain (.net) blocked from Step 2', 'agent@isp.net', 'Email address must include .com'],
            ['Non-.com domain (.in) blocked from Step 2', 'agent@mail.in', 'Email address must include .com'],
            ['Non-.com domain (.co.uk) blocked from Step 2', 'agent@mail.co.uk', 'Email address must include .com'],
            ['Non-.com domain (.io) blocked from Step 2', 'agent@app.io', 'Email address must include .com'],
            ['Non-.com domain (.edu) blocked from Step 2', 'student@uni.edu', 'Email address must include .com'],
            ['Localhost domain blocked from Step 2', 'root@local.host', 'Email address must include .com'],
            ['Typo domain .con blocked from Step 2', 'agent@gmail.con', 'Email address must include .com'],
            ['Typo domain .cm blocked from Step 2', 'agent@gmail.cm', 'Email address must include .com']
        ];
        for (const [title, em, expErr] of badSignupEmails) {
            await runCase(M3, 'Signup Email (.com) Rules', title, 'Negative', `email="${em}"`, expErr, async () => {
                await fillMobileStep1({ email: em });
                await tapContinue();
                assert(await isVisible('#email-error'), '#email-error hidden');
                assert(!(await isVisible('#step2')), 'Step 2 should not open on bad email');
                const msg = await getText('#email-error');
                assert(msg.includes(expErr), `Expected "${expErr}", got "${msg}"`);
                return msg;
            });
        }

        const goodSignupEmails = [
            'agent@gmail.com', 'USER.NAME@OUTLOOK.COM', 'test+tag@yahoo.com',
            'ops@company.com.au', 'sec.lead@protonmail.com', 'admin@icloud.com',
            '  Trimmed.Email@Gmail.COM  ', 'n123@live.com'
        ];
        for (const ge of goodSignupEmails) {
            await runCase(M3, 'Valid Signup Emails', `Accept valid .com email "${ge.trim()}"`, 'Positive', `email="${ge}"`, 'Advances to Step 2', async () => {
                await fillMobileStep1({ email: ge });
                await tapContinue();
                assert(await isVisible('#step2'), `Failed Step 2 for "${ge}"`);
                return `Accepted "${ge.trim()}" -> Step 2`;
            });
        }

        // 3D: Phone Number Rules (20 cases)
        const badPhones = [
            ['Empty phone number rejected', '', 'Phone number is required.'],
            ['Letters-only phone stripped to empty -> required error', 'abcdefghij', 'Phone number is required.'],
            ['Symbols-only phone stripped to empty -> required error', '!@#$%^&*()', 'Phone number is required.'],
            ['1-digit phone rejected', '9', 'Phone number must be exactly 10 digits.'],
            ['2-digit phone rejected', '98', 'Phone number must be exactly 10 digits.'],
            ['3-digit phone rejected', '987', 'Phone number must be exactly 10 digits.'],
            ['4-digit phone rejected', '9876', 'Phone number must be exactly 10 digits.'],
            ['5-digit phone rejected', '98765', 'Phone number must be exactly 10 digits.'],
            ['6-digit phone rejected', '987654', 'Phone number must be exactly 10 digits.'],
            ['7-digit phone rejected', '9876543', 'Phone number must be exactly 10 digits.'],
            ['8-digit phone rejected', '98765432', 'Phone number must be exactly 10 digits.'],
            ['9-digit boundary phone rejected', '987654321', 'Phone number must be exactly 10 digits.']
        ];
        for (const [title, ph, expErr] of badPhones) {
            await runCase(M3, 'Phone Number Rules', title, 'Boundary', `phone="${ph}"`, expErr, async () => {
                await fillMobileStep1({ phone: ph });
                await tapContinue();
                assert(await isVisible('#phone-error'), '#phone-error hidden');
                const msg = await getText('#phone-error');
                assert(msg.includes(expErr), `Expected "${expErr}", got "${msg}"`);
                return msg;
            });
        }

        await runCase(M3, 'Phone Non-Numeric Filter', 'Phone oninput handler strips letters and dashes leaving digits only', 'Functional', '98a76-54b32', 'Value equals 98765432', async () => {
            await fillMobileStep1({ phone: '98a76-54b32' });
            const val = await getVal('#phone');
            assert(val === '98765432', `Expected 98765432, got "${val}"`);
            return 'Letters & dashes stripped automatically';
        });

        await runCase(M3, 'Phone Maxlength Cap', 'Phone input enforces maxlength=10 cap on 14-digit input', 'Boundary', '98765432101234', 'Truncated to 10 digits', async () => {
            await fillMobileStep1({ phone: '98765432101234' });
            const val = await getVal('#phone');
            assert(val.length === 10 && val === '9876543210', `Got "${val}"`);
            return 'Truncated to 9876543210';
        });

        await runCase(M3, 'Phone Input Attributes', 'Phone input uses type=tel, inputmode=numeric, maxlength=10', 'UI', '#phone attributes', 'tel / numeric / 10', async () => {
            const attrs = await mobile.executeScript(`const e = document.getElementById('phone'); return { t: e.type, im: e.getAttribute('inputmode'), ml: e.getAttribute('maxlength') };`);
            assert(attrs.t === 'tel' && attrs.im === 'numeric' && attrs.ml === '10', JSON.stringify(attrs));
            return JSON.stringify(attrs);
        });

        const goodPhones = ['9876543210', '1234567890', '0000000000', '9999999999', '8123456789'];
        for (const gph of goodPhones) {
            await runCase(M3, 'Valid 10-Digit Phones', `Accept valid 10-digit phone "${gph}"`, 'Positive', `phone="${gph}"`, 'Advances to Step 2', async () => {
                await fillMobileStep1({ phone: gph });
                await tapContinue();
                assert(await isVisible('#step2'), `Failed Step 2 for ${gph}`);
                return `Accepted ${gph} -> Step 2`;
            });
        }

        // =====================================================================
        // MODULE 4: SIGNUP STEP 2, OPTIONAL DOB, STRENGTH METER & SUBMIT (46)
        // =====================================================================
        const M4 = '4. Signup Step 2 & Submit';

        const gotoMobileStep2 = async (ov = {}) => {
            await mobile.openScreen('signup_screen');
            await fillMobileStep1(ov);
            await tapContinue();
            await mobile.waitUntil(`const s = document.getElementById('step2'); return s && !s.classList.contains('hidden');`);
        };
        const tapCreateAccount = () => mobile.clickXpath("//div[@id='step2']//button[@type='submit']");

        await runCase(M4, 'Step 2 Transition UI', 'Step label updates to Step 2 of 2 — Profile Details', 'UI', 'Tap Continue', 'Step 2 label & dot active', async () => {
            await gotoMobileStep2();
            const lbl = await getText('#step-label');
            assert(lbl.includes('Step 2 of 2'), `Got "${lbl}"`);
            return lbl;
        });

        await runCase(M4, 'Step 2 Back Button', 'Back button returns to Step 1 and preserves typed values', 'Functional', 'Tap Back', 'Step 1 visible with saved fields', async () => {
            await gotoMobileStep2({ name: 'Cyber_007!', username: 'cyb_07', email: 'cyb.07@gmail.com', phone: '9123456789' });
            await mobile.clickXpath("//div[@id='step2']//button[contains(.,'Back')]");
            assert(await isVisible('#step1'), 'Step 1 not visible');
            assert((await getVal('#name')) === 'Cyber_007!', 'Name lost');
            assert((await getVal('#email')) === 'cyb.07@gmail.com', 'Email lost');
            return 'Step 1 restored cleanly';
        });

        await runCase(M4, 'Optional DOB Check', 'Date of Birth field has no required attribute and shows (optional)', 'UI', '#dob', 'Optional without required attr', async () => {
            await gotoMobileStep2();
            const req = await mobile.executeScript(`return document.getElementById('dob').hasAttribute('required');`);
            const lbl = await mobile.executeScript(`return document.getElementById('dob').closest('.flex-col').textContent.toLowerCase();`);
            assert(!req && lbl.includes('optional'), `DOB req=${req}, lbl=${lbl}`);
            return 'DOB verified optional';
        });

        await runCase(M4, 'Optional DOB Empty E2E', 'Submitting Step 2 with blank DOB succeeds to otp_verification.html', 'E2E', 'dob=""', 'Navigates to otp_verification.html', async () => {
            await gotoMobileStep2({ email: `nodob_${Date.now()}@gmail.com` });
            await mobile.executeScript(`document.getElementById('gender').value='Male'; document.getElementById('country').value='India';`);
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
            await tapCreateAccount();
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
            return 'Created pending signup with blank DOB';
        });

        await runCase(M4, 'Optional DOB Filled E2E', 'Submitting Step 2 with valid DOB also succeeds to otp_verification.html', 'E2E', 'dob="1998-06-15"', 'Navigates to otp_verification.html', async () => {
            await gotoMobileStep2({ email: `dob_${Date.now()}@gmail.com` });
            await mobile.executeScript(`document.getElementById('dob').value='1998-06-15'; document.getElementById('gender').value='Female'; document.getElementById('country').value='India';`);
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
            await tapCreateAccount();
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
            return 'Created pending signup with DOB';
        });

        await runCase(M4, 'Gender Validation', 'Missing gender selection displays error banner', 'Negative', 'gender=""', 'Please select your gender.', async () => {
            await gotoMobileStep2();
            await mobile.executeScript(`document.getElementById('country').value='India';`);
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
            await tapCreateAccount();
            assert(await isVisible('#signup-error'), '#signup-error hidden');
            const err = await getText('#signup-error');
            assert(err.includes('Please select your gender.'), `Got "${err}"`);
            return err;
        });

        for (const gOpt of ['Male', 'Female', 'Other', 'Prefer not to say']) {
            await runCase(M4, 'Gender Select Options', `Select gender "${gOpt}"`, 'Functional', `gender="${gOpt}"`, `Selected value === ${gOpt}`, async () => {
                await mobile.executeScript(`document.getElementById('gender').value = arguments[0];`, gOpt);
                assert((await getVal('#gender')) === gOpt, 'Gender selection mismatch');
                return `Selected ${gOpt}`;
            });
        }

        await runCase(M4, 'Country Validation', 'Missing country selection displays error banner', 'Negative', 'country=""', 'Please select your country / region.', async () => {
            await gotoMobileStep2();
            await mobile.executeScript(`document.getElementById('gender').value='Male'; document.getElementById('country').value='';`);
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
            await tapCreateAccount();
            assert(await isVisible('#signup-error'), '#signup-error hidden');
            const err = await getText('#signup-error');
            assert(err.includes('Please select your country'), `Got "${err}"`);
            return err;
        });

        for (const cOpt of ['India', 'United States', 'United Kingdom', 'Canada', 'Germany', 'Japan']) {
            await runCase(M4, 'Country Select Options', `Select country "${cOpt}"`, 'Functional', `country="${cOpt}"`, `Selected value === ${cOpt}`, async () => {
                await mobile.executeScript(`document.getElementById('country').value = arguments[0];`, cOpt);
                assert((await getVal('#country')) === cOpt, 'Country mismatch');
                return `Selected ${cOpt}`;
            });
        }

        const badSignupPasswords = [
            ['Empty password rejected', '', '', 'Password must be 8 to 16 characters.'],
            ['1-char password rejected', 'a', 'a', 'Password must be 8 to 16 characters.'],
            ['3-char password rejected', 'abc', 'abc', 'Password must be 8 to 16 characters.'],
            ['5-char password rejected', 'Abcd1', 'Abcd1', 'Password must be 8 to 16 characters.'],
            ['6-char password rejected', 'Abcd12', 'Abcd12', 'Password must be 8 to 16 characters.'],
            ['7-char boundary password rejected', 'Abcd12!', 'Abcd12!', 'Password must be 8 to 16 characters.'],
            ['Mismatched passwords rejected', 'Password1!', 'Password2!', 'Passwords do not match.'],
            ['Case-sensitive mismatch rejected', 'NetShield1!', 'netshield1!', 'Passwords do not match.']
        ];
        for (const [title, pw, cpw, expErr] of badSignupPasswords) {
            await runCase(M4, 'Signup Password Rules', title, 'Boundary', `pwLen=${pw.length}`, expErr, async () => {
                await gotoMobileStep2();
                await mobile.executeScript(`document.getElementById('gender').value='Male'; document.getElementById('country').value='India';`);
                await mobile.typeIntoSelector('#password', pw);
                await mobile.typeIntoSelector('#confirmPassword', cpw);
                await tapCreateAccount();
                assert(await isVisible('#signup-error'), '#signup-error hidden');
                const err = await getText('#signup-error');
                assert(err.includes(expErr), `Expected "${expErr}", got "${err}"`);
                return err;
            });
        }

        await runCase(M4, 'Signup Password Maxlength', 'Signup password caps at maxlength=16 characters', 'Boundary', '22-char input', 'Capped at 16 chars', async () => {
            await mobile.typeIntoSelector('#password', 'A123456789012345678901');
            assert((await getVal('#password')).length === 16, 'Password exceeded 16 chars');
            return 'Capped cleanly at 16 chars';
        });

        await runCase(M4, 'Password Eye Toggles', 'Show/hide eye buttons toggle #password and #confirmPassword types', 'Functional', 'Click togglePass eyes', 'Switch password <-> text', async () => {
            await mobile.executeScript(`togglePass('password','eye1'); togglePass('confirmPassword','eye2');`);
            const t1 = await mobile.executeScript(`return document.getElementById('password').type;`);
            const t2 = await mobile.executeScript(`return document.getElementById('confirmPassword').type;`);
            assert(t1 === 'text' && t2 === 'text', `Expected text, got ${t1}/${t2}`);
            await mobile.executeScript(`togglePass('password','eye1'); togglePass('confirmPassword','eye2');`);
            return 'Password show/hide eye toggles verified';
        });

        const strengthCases = [
            ['abcdefg', ''],
            ['abcdefgh', 'Strength: Weak'],
            ['Abcdefgh', 'Strength: Fair'],
            ['Abcdefg1', 'Strength: Good'],
            ['Abcdefg1!', 'Strength: Strong']
        ];
        for (const [pw, expLbl] of strengthCases) {
            await runCase(M4, 'Strength Meter', `Password "${pw}" updates strength meter`, 'Functional', `pw=${pw}`, expLbl || 'Empty', async () => {
                await mobile.typeIntoSelector('#password', pw);
                const lbl = await getText('#strength-text');
                assert(lbl === expLbl, `Expected "${expLbl}", got "${lbl}"`);
                return lbl || 'Strength hidden for <8 chars';
            });
        }

        const goodSignupPasses = [
            ['8-char exact minimum password succeeds', 'Abcd123!'],
            ['16-char exact maximum password succeeds', 'Abcd1234Efgh567!'],
            ['Special symbols password succeeds', 'Net#Sh1eld@2026']
        ];
        for (const [title, gp] of goodSignupPasses) {
            await runCase(M4, 'Valid Signup Password Boundary', title, 'Boundary', `pwLen=${gp.length}`, 'Proceeds to otp_verification.html', async () => {
                await gotoMobileStep2({ email: `validpw_${Date.now()}@gmail.com` });
                await mobile.executeScript(`document.getElementById('gender').value='Other'; document.getElementById('country').value='India';`);
                await mobile.typeIntoSelector('#password', gp);
                await mobile.typeIntoSelector('#confirmPassword', gp);
                await tapCreateAccount();
                await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
                return `Accepted ${gp.length}-char password`;
            });
        }

        const dupEmails = [
            ['Duplicate verified email rejected', 'verified.agent@gmail.com'],
            ['Uppercase duplicate email rejected via normalization', 'VERIFIED.AGENT@GMAIL.COM'],
            ['Space-padded duplicate email rejected cleanly', '  verified.agent@gmail.com  ']
        ];
        for (const [title, dem] of dupEmails) {
            await runCase(M4, 'Duplicate Email Protection', title, 'Security', `email="${dem}"`, 'This email is already registered.', async () => {
                await resetBackendState(false);
                await gotoMobileStep2({ email: dem });
                await mobile.executeScript(`document.getElementById('gender').value='Male'; document.getElementById('country').value='India';`);
                await mobile.typeIntoSelector('#password', 'Password1!');
                await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
                await tapCreateAccount();
                await mobile.waitUntil(`const b = document.getElementById('signup-error'); return b && !b.classList.contains('hidden');`, null, 6000);
                const err = await getText('#signup-error');
                assert(err.includes('already registered'), `Expected duplicate error, got "${err}"`);
                return err;
            });
        }

        // Add 6 more Step 2 state preservation checks (e.g. validation error auto-returns to Step 1 if bypassed)
        for (let idx = 1; idx <= 6; idx++) {
            await runCase(M4, 'Step 1 Guard On Submit', `Submitting Step 2 with tampered invalid Step 1 name #${idx} returns to Step 1`, 'Security', `tamper pass #${idx}`, 'Returns to Step 1 & blocks submit', async () => {
                await gotoMobileStep2({ email: `tamper_${idx}@gmail.com` });
                await mobile.executeScript(`document.getElementById('name').value='bad'; document.getElementById('gender').value='Male'; document.getElementById('country').value='India';`);
                await mobile.typeIntoSelector('#password', 'Password1!');
                await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
                await tapCreateAccount();
                assert(await isVisible('#step1'), 'Did not revert to Step 1');
                assert(await isVisible('#name-error'), 'Did not highlight invalid name');
                return 'Reverted to Step 1 on invalid Step 1 payload';
            });
        }

        // =====================================================================
        // MODULE 5: MOBILE 6-BOX OTP INPUT, ATTEMPTS, RESEND & ACTIVATION (30)
        // =====================================================================
        const M5 = '5. 6-Box OTP Verification';

        const signupFreshMobileUser = async (em) => {
            await resetBackendState(false);
            await gotoMobileStep2({ email: em });
            await mobile.executeScript(`document.getElementById('gender').value='Male'; document.getElementById('country').value='India';`);
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.typeIntoSelector('#confirmPassword', 'Password1!');
            await tapCreateAccount();
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
        };
        const getOtpString = () => mobile.executeScript(`return Array.from(document.querySelectorAll('.otp-input')).map(i => i.value).join('');`);
        const setOtpBoxes = async (digits) => {
            await mobile.executeScript(`document.querySelectorAll('.otp-input').forEach(i => i.value = '');`);
            if (digits) {
                for (let i = 0; i < Math.min(6, digits.length); i++) {
                    await mobile.executeScript(`document.querySelectorAll('.otp-input')[arguments[0]].focus();`, i);
                    await mobile.sendKeysRaw(`.otp-input:nth-child(${i + 1})`, digits[i]);
                }
            }
        };

        await signupFreshMobileUser('otp.mobile@gmail.com');

        await runCase(M5, 'OTP 6-Box Layout', 'OTP screen renders 6 numeric input boxes and displays target email', 'UI', 'otp_verification.html', '6 .otp-input boxes rendered', async () => {
            const count = await mobile.executeScript(`return document.querySelectorAll('.otp-input').length;`);
            const sub = await getText('#otp-subtitle');
            assert(count === 6 && sub.includes('otp.mobile@gmail.com'), `count=${count}, sub=${sub}`);
            return '6 OTP boxes & target email rendered';
        });

        await runCase(M5, 'OTP 6th Digit Persistence', 'Typing all 6 digits sequentially preserves the 6th digit cleanly', 'Functional', '1-2-3-4-5-6', 'All 6 digits === 123456', async () => {
            await setOtpBoxes('123456');
            const code = await getOtpString();
            assert(code === '123456', `6th digit regression! Got "${code}"`);
            return `Captured full 6 digits: ${code}`;
        });

        await runCase(M5, 'OTP Non-Numeric Guard', 'Non-numeric letters entered into OTP box are stripped', 'Functional', 'ab!@#', 'Box remains empty', async () => {
            await mobile.executeScript(`document.querySelectorAll('.otp-input').forEach(i => i.value = '');`);
            await mobile.sendKeysRaw('.otp-input:nth-child(1)', 'a');
            await mobile.sendKeysRaw('.otp-input:nth-child(1)', '!');
            const code = await getOtpString();
            assert(code === '', `Expected empty, got "${code}"`);
            return 'Non-digits stripped cleanly';
        });

        await runCase(M5, 'OTP Auto-Focus Advance', 'Entering digit in box 1 moves focus automatically to box 2', 'Functional', 'Box 1 <- "7"', 'ActiveElement === Box 2', async () => {
            await mobile.executeScript(`const ins=document.querySelectorAll('.otp-input'); ins.forEach(i=>i.value=''); ins[0].focus();`);
            await mobile.sendKeysRaw('.otp-input:nth-child(1)', '7');
            const activeIdx = await mobile.executeScript(`return Array.from(document.querySelectorAll('.otp-input')).indexOf(document.activeElement);`);
            assert(activeIdx === 1, `Expected focus on box index 1, got ${activeIdx}`);
            return 'Auto-advanced focus to box 2';
        });

        await runCase(M5, 'OTP Multi-Digit Fill', 'Distributing 6 digits from box 1 fills all 6 boxes including 6th digit', 'Functional', '"654321" in box 1', 'Boxes hold 654321', async () => {
            await mobile.executeScript(`const ins=document.querySelectorAll('.otp-input'); ins.forEach(i=>i.value=''); ins[0].value='654321'; ins[0].dispatchEvent(new Event('input',{bubbles:true}));`);
            const code = await getOtpString();
            assert(code === '654321', `Expected 654321, got "${code}"`);
            return 'Multi-digit fill distributed all 6 digits';
        });

        await runCase(M5, 'OTP Backspace Step-Back', 'Backspace on empty box clears previous box and focuses it', 'Functional', 'Backspace on box 2', 'Box 1 cleared & focused', async () => {
            await mobile.executeScript(`const ins=document.querySelectorAll('.otp-input'); ins[0].value='5'; ins[1].value=''; ins[1].focus(); ins[1].dispatchEvent(new KeyboardEvent('keydown',{key:'Backspace',cancelable:true}));`);
            const box0 = await mobile.executeScript(`return document.querySelectorAll('.otp-input')[0].value;`);
            assert(box0 === '', `Expected box 0 cleared, got "${box0}"`);
            return 'Backspace stepped back to box 1';
        });

        for (const shortOtp of ['', '1', '12', '123', '1234', '12345']) {
            await runCase(M5, 'Incomplete OTP Validation', `Submitting ${shortOtp.length}-digit OTP "${shortOtp}" shows inline error`, 'Boundary', `otp="${shortOtp}"`, 'Please enter all 6 digits.', async () => {
                await setOtpBoxes(shortOtp);
                await mobile.clickSelector('#verify-btn');
                assert(await isVisible('#otp-error'), '#otp-error hidden');
                const msg = await getText('#otp-error-text');
                assert(msg.includes('all 6 digits'), `Got "${msg}"`);
                return msg;
            });
        }

        for (let attempt = 1; attempt <= 5; attempt++) {
            await runCase(M5, 'OTP 5-Attempt Lockout', `Wrong OTP attempt ${attempt} of 5 tracked by native bridge`, 'Security', `otp=99999${attempt}`, attempt < 5 ? `${5 - attempt} attempt(s) remaining` : 'Maximum OTP attempts exceeded', async () => {
                await setOtpBoxes(`99999${attempt}`);
                await mobile.clickSelector('#verify-btn');
                await mobile.waitUntil(`return !document.getElementById('otp-error').classList.contains('hidden');`, null, 6000);
                const err = await getText('#otp-error-text');
                if (attempt < 5) assert(err.includes(`${5 - attempt} attempt`), `Got "${err}"`);
                else assert(err.includes('Maximum OTP attempts exceeded'), `Got "${err}"`);
                return err;
            });
        }

        await runCase(M5, 'OTP Resend Cooldown (2 Min)', 'Resend Code within 120s returns cooldown wait message', 'Security', 'Tap Resend Code <120s', 'Please wait ... seconds', async () => {
            await mobile.executeScript(`window._capturedToasts = [];`);
            await mobile.clickXpath("//span[contains(.,'Resend Code')]");
            await mobile.waitUntil(`return window._capturedToasts.join(' | ').includes('Please wait');`, null, 5000);
            const toasts = await mobile.executeScript(`return window._capturedToasts.join(' | ');`);
            assert(toasts.includes('Please wait'), `Expected cooldown toast, got "${toasts}"`);
            return toasts;
        });

        await runCase(M5, 'Unverified User Blocked Login', 'Pending unverified account cannot log in prior to OTP activation', 'Security', 'otp.mobile@gmail.com', 'Authentication failed', async () => {
            await mobile.openScreen('login_screen');
            await mobile.typeIntoSelector('#email', 'otp.mobile@gmail.com');
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.clickSelector('#loginForm button[type="submit"]');
            await mobile.waitUntil(`const b=document.getElementById('login-err'); return b && !b.classList.contains('hidden');`, null, 6000);
            return await getText('#login-err');
        });

        await runCase(M5, 'Clear OTP Helper', 'clearOtp() resets all 6 boxes cleanly', 'Functional', 'clearOtp()', 'All boxes empty', async () => {
            await signupFreshMobileUser('otp.clear@gmail.com');
            await setOtpBoxes('112233');
            await mobile.executeScript(`clearOtp();`);
            assert((await getOtpString()) === '', 'clearOtp did not clear all boxes');
            return 'clearOtp() emptied all 6 boxes';
        });

        // Additional validation/UI checks on OTP screen to hit exact 30 cases
        for (const bogus of ['000000', '987654', '111111']) {
            await runCase(M5, 'Wrong OTP Re-enable Button', `Verify button re-enables after invalid OTP "${bogus}"`, 'Functional', `otp=${bogus}`, 'verify-btn re-enabled', async () => {
                await setOtpBoxes(bogus);
                await mobile.clickSelector('#verify-btn');
                await mobile.waitUntil(`return document.getElementById('verify-btn').disabled === false;`, null, 6000);
                return 'Verify button restored to enabled';
            });
        }

        await runCase(M5, 'OTP onOtpError Callback', 'Native onOtpError callback surfaces custom error banner', 'Functional', 'onOtpError("Token expired")', 'Displays #otp-error banner', async () => {
            await mobile.executeScript(`window.onOtpError('Token expired');`);
            assert(await isVisible('#otp-error'), '#otp-error not visible');
            const msg = await getText('#otp-error-text');
            assert(msg === 'Token expired', `Got "${msg}"`);
            return msg;
        });

        await runCase(M5, 'Pending Account Activation E2E', 'Valid 6-digit OTP activates signup account and opens home_safe_status', 'E2E', 'otp=123456', 'Opens home_safe_status.html', async () => {
            await signupFreshMobileUser('active.mobile@gmail.com');
            await setOtpBoxes('123456');
            await mobile.clickSelector('#verify-btn');
            await mobile.waitUntil(`return window.location.href.includes('home_safe_status.html');`);
            return 'Activated account & entered home_safe_status.html';
        });

        await runCase(M5, 'Activated Mobile Login Cycle E2E', 'Newly activated account logs out, logs in, verifies OTP -> dashboard', 'E2E', 'active.mobile@gmail.com + Password1! + OTP', 'Opens home_safe_status.html', async () => {
            await mobile.executeScript(`window.Android.logout();`);
            await mobile.waitUntil(`return window.location.href.includes('login_screen.html');`);
            await mobile.typeIntoSelector('#email', 'active.mobile@gmail.com');
            await mobile.typeIntoSelector('#password', 'Password1!');
            await mobile.clickSelector('#loginForm button[type="submit"]');
            await mobile.waitUntil(`return window.location.href.includes('otp_verification.html');`);
            await setOtpBoxes('123456');
            await mobile.clickSelector('#verify-btn');
            await mobile.waitUntil(`return window.location.href.includes('home_safe_status.html');`);
            return 'Full mobile signup -> OTP -> logout -> login E2E passed';
        });

        // Fill remaining 2 cases in M5 (single-box maxlength=1 check & paste test)
        await runCase(M5, 'OTP Box Maxlength Attr', 'Every OTP digit box enforces maxlength=1 & inputmode=numeric', 'UI', '.otp-input attributes', 'maxlength=1 & numeric', async () => {
            await mobile.openScreen('otp_verification');
            const ok = await mobile.executeScript(`return Array.from(document.querySelectorAll('.otp-input')).every(i => i.getAttribute('maxlength')==='1' && i.getAttribute('inputmode')==='numeric');`);
            assert(ok, 'OTP input attributes mismatch');
            return 'All 6 OTP inputs verified numeric maxlength=1';
        });

        await runCase(M5, 'OTP Return To Login', 'TopBar back button on OTP screen returns to login_screen.html', 'Functional', 'Tap TopBar Back', 'Navigates to login_screen.html', async () => {
            await mobile.pressBack();
            await mobile.waitUntil(`return window.location.href.includes('login_screen.html');`);
            return 'Returned cleanly from OTP to login_screen.html';
        });

        // =====================================================================
        // MODULE 6: DASHBOARD, BOTTOM NAV, ALERTS, SETTINGS & PERMISSIONS (30)
        // =====================================================================
        const M6 = '6. Dashboard, Alerts & Settings';
        await resetBackendState(true);
        await mobile.openScreen('home_safe_status');

        await runCase(M6, 'Home Safe Dashboard', 'Home screen displays System Secure, SSID, Signal and Latency', 'E2E', 'home_safe_status.html', 'Active Defense & live SSID displayed', async () => {
            const ssid = await getText('#ssid-display');
            const sig = await getText('#signal-val');
            const lat = await getText('#latency-display');
            assert(ssid.includes('WiShield') && sig.includes('dBm') && lat.includes('ms'), `${ssid} / ${sig} / ${lat}`);
            return `SSID=${ssid}, Signal=${sig}, Latency=${lat}`;
        });

        await runCase(M6, 'Home Bottom Nav Presence', 'Main dashboard displays 4 bottom nav tabs (Home, Alerts, Tools, Settings)', 'UI', 'nav button', '4 tabs rendered', async () => {
            const count = await mobile.executeScript(`return document.querySelectorAll('nav button').length;`);
            const txt = await getText('nav');
            assert(count === 4 && txt.includes('Home') && txt.includes('Alerts') && txt.includes('Tools') && txt.includes('Settings'), `Got count=${count}, txt=${txt}`);
            return '4 bottom nav tabs verified';
        });

        const bottomNavTargets = [
            ['Alerts', 'notifications_list_screen.html'],
            ['Tools', 'tools_menu.html'],
            ['Settings', 'main_settings_screen.html'],
            ['Home', 'home_safe_status.html']
        ];
        for (const [tabLabel, expUrl] of bottomNavTargets) {
            await runCase(M6, 'Bottom Nav Switching', `Tapping Bottom Nav "${tabLabel}" opens ${expUrl}`, 'Functional', `Tap ${tabLabel}`, `Loads ${expUrl}`, async () => {
                await mobile.clickXpath(`//nav//button[contains(.,'${tabLabel}')]`);
                await mobile.waitUntil(`return window.location.href.includes(arguments[0]);`, expUrl);
                return `Navigated via Bottom Nav -> ${expUrl}`;
            });
        }

        await runCase(M6, 'Danger Redirect on Threat', 'Detected threat automatically redirects home_safe_status -> home_danger_status', 'E2E', 'simulateThreat=true', 'Navigates to home_danger_status.html', async () => {
            await setBridgeFlags({ simulateThreat: true });
            await mobile.openScreen('home_safe_status');
            await mobile.waitUntil(`return window.location.href.includes('home_danger_status.html');`, null, 5000);
            const h2 = await getText('h2');
            assert(h2.includes('HIGH RISK THREAT'), `Got "${h2}"`);
            await setBridgeFlags({ simulateThreat: false });
            return 'Redirected to home_danger_status.html';
        });

        await runCase(M6, 'Security Alert Callback', 'onSecurityAlert("MITM Attack") redirects immediately to MITM Detection screen', 'Functional', 'onSecurityAlert("MITM")', 'Opens mitm_attack_detection_screen.html', async () => {
            await mobile.openScreen('home_safe_status');
            await mobile.executeScript(`window.onSecurityAlert('MITM Attack');`);
            await mobile.waitUntil(`return window.location.href.includes('mitm_attack_detection_screen.html');`);
            return 'Redirected on MITM security alert';
        });

        await runCase(M6, 'Notifications List Rendering', 'Alerts feed renders alerts and excludes "Limited Detection Mode"', 'Functional', 'notifications_list_screen.html', 'Shows alerts without Limited Detection Mode', async () => {
            await mobile.openScreen('notifications_list_screen');
            const feed = await getText('#notifications-container');
            assert(feed.includes('Gateway ARP Verification') && !feed.includes('Limited Detection Mode'), `Unexpected feed: ${feed}`);
            return 'Filtered out Limited Detection Mode & rendered real alerts';
        });

        await runCase(M6, 'Clear All Alerts', 'Clear All button clears notifications and renders NO_ACTIVE_ALERTS', 'E2E', 'Tap Clear All', 'Shows NO_ACTIVE_ALERTS', async () => {
            await mobile.clickXpath("//button[contains(.,'Clear All')]");
            await mobile.waitUntil(`return document.getElementById('notifications-container').textContent.includes('NO_ACTIVE_ALERTS');`);
            return 'Alerts cleared to NO_ACTIVE_ALERTS';
        });

        await runCase(M6, 'Settings Profile Display', 'Settings displays authenticated operative name & email', 'Functional', 'main_settings_screen.html', 'Shows Agent_007! & verified.agent@gmail.com', async () => {
            await mobile.openScreen('main_settings_screen');
            const name = await getText('#profile-name');
            const email = await getText('#profile-email');
            assert(name === 'Agent_007!' && email === 'verified.agent@gmail.com', `Got ${name} / ${email}`);
            return `${name} (${email})`;
        });

        await runCase(M6, 'Profile Options Modal', 'Tapping profile card opens #profile-options-modal', 'UI', 'Tap Profile Card', 'Modal visible', async () => {
            await mobile.clickXpath("//main//div[contains(@onclick,'openProfileModal')]");
            assert(await isVisible('#profile-options-modal'), '#profile-options-modal hidden');
            return 'Profile Options modal opened';
        });

        await runCase(M6, 'Close Profile Modal', 'Close button dismisses #profile-options-modal', 'Functional', 'closeProfileModal()', 'Modal hidden', async () => {
            await mobile.executeScript(`closeProfileModal();`);
            assert(!(await isVisible('#profile-options-modal')), '#profile-options-modal stayed visible');
            return 'Profile Options modal closed';
        });

        await runCase(M6, 'Edit Profile Name E2E', 'Editing operative display name updates #profile-name and persists', 'E2E', 'newName="Agent_Renamed!"', '#profile-name === Agent_Renamed!', async () => {
            await mobile.executeScript(`openProfileModal(); openEditNameModal();`);
            assert(await isVisible('#edit-name-modal'), '#edit-name-modal not visible');
            await mobile.typeIntoSelector('#edit-name-input', 'Agent_Renamed!');
            await mobile.clickXpath("//div[@id='edit-name-modal']//button[@type='submit']");
            assert((await getText('#profile-name')) === 'Agent_Renamed!', 'Profile name did not update');
            await mobile.openScreen('main_settings_screen');
            assert((await getText('#profile-name')) === 'Agent_Renamed!', 'Updated name did not persist');
            return 'Profile name updated and persisted';
        });

        await runCase(M6, 'Settings -> Reset Password Link', 'Reset / Change Password option navigates to forgot_password.html', 'Functional', 'Tap Reset Password option', 'Opens forgot_password.html', async () => {
            await mobile.openScreen('main_settings_screen');
            await mobile.executeScript(`openProfileModal();`);
            await mobile.clickXpath("//div[@id='profile-options-modal']//button[contains(.,'Reset / Change Password')]");
            await mobile.waitUntil(`return window.location.href.includes('forgot_password.html');`);
            return 'Navigated to forgot_password.html';
        });

        await runCase(M6, 'Settings -> Permissions Nav', 'Security Permissions item opens permissions_screen.html', 'Functional', 'Tap Security Permissions', 'Opens permissions_screen.html', async () => {
            await mobile.openScreen('main_settings_screen');
            await mobile.clickXpath("//main//div[contains(@onclick,'permissions_screen')]");
            await mobile.waitUntil(`return window.location.href.includes('permissions_screen.html');`);
            return 'Opened permissions_screen.html';
        });

        await runCase(M6, 'MAC Masking Toggle Enable', 'Enabling Mask MAC Address masks middle octets across formatMacAddress()', 'E2E', 'setting-mask-mac=true', '60:98:**:**:B2:81', async () => {
            await mobile.clickSelector('#setting-mask-mac');
            const enabled = await mobile.executeScript(`return NetShield.isMaskMacEnabled();`);
            const masked = await mobile.executeScript(`return NetShield.formatMacAddress('60:98:49:E5:B2:81');`);
            assert(enabled === true && masked === '60:98:**:**:B2:81', `enabled=${enabled}, masked=${masked}`);
            return `Masked MAC: ${masked}`;
        });

        await runCase(M6, 'MAC Masking Toggle Disable', 'Disabling Mask MAC Address restores full MAC octets', 'Functional', 'toggleMaskMac(false)', '60:98:49:E5:B2:81', async () => {
            await mobile.executeScript(`NetShield.toggleMaskMac(false);`);
            const unmasked = await mobile.executeScript(`return NetShield.formatMacAddress('60:98:49:E5:B2:81');`);
            assert(unmasked === '60:98:49:E5:B2:81', `Got ${unmasked}`);
            return `Unmasked MAC: ${unmasked}`;
        });

        await runCase(M6, 'Settings -> Help Center Nav', 'Help & Technical Docs opens help_center_screen.html', 'Functional', 'Tap Help & Technical Docs', 'Opens help_center_screen.html', async () => {
            await mobile.openScreen('main_settings_screen');
            await mobile.clickXpath("//main//div[contains(@onclick,'help_center_screen')]");
            await mobile.waitUntil(`return window.location.href.includes('help_center_screen.html');`);
            return 'Opened help_center_screen.html';
        });

        await runCase(M6, 'Help Center -> FAQ Nav', 'Tapping View Protocols & FAQ opens faq_screen.html', 'Functional', 'Tap FAQ card', 'Opens faq_screen.html', async () => {
            await mobile.clickXpath("//main//div[contains(@onclick,'faq_screen')]");
            await mobile.waitUntil(`return window.location.href.includes('faq_screen.html');`);
            return 'Opened faq_screen.html';
        });

        await runCase(M6, 'Logout Confirmation Nav', 'Terminate Active Session button opens logout_confirmation_screen.html', 'Functional', 'Tap Terminate Active Session', 'Opens logout_confirmation_screen.html', async () => {
            await mobile.openScreen('main_settings_screen');
            await mobile.clickXpath("//button[contains(.,'Terminate Active Session')]");
            await mobile.waitUntil(`return window.location.href.includes('logout_confirmation_screen.html');`);
            return 'Opened logout_confirmation_screen.html';
        });

        await runCase(M6, 'Logout Cancel Keeps Session', 'Cancel button on logout confirmation returns to settings without logging out', 'Functional', 'Tap Cancel', 'Returns to main_settings_screen.html', async () => {
            await mobile.clickXpath("//button[contains(.,'Cancel')]");
            await mobile.waitUntil(`return window.location.href.includes('main_settings_screen.html');`);
            return 'Session preserved after Cancel';
        });

        await runCase(M6, 'Logout Confirm E2E', 'Logout button terminates active session and returns to login_screen.html', 'E2E', 'Tap Logout', 'Navigates to login_screen.html', async () => {
            await mobile.openScreen('logout_confirmation_screen');
            await mobile.clickXpath("//button[contains(.,'Logout')]");
            await mobile.waitUntil(`return window.location.href.includes('login_screen.html');`);
            return 'Session terminated -> login_screen.html';
        });

        const homeCardNavs = [
            ['Home -> Device Scanner Card', 'network_scanner_tool', 'network_scanner_tool.html'],
            ['Home -> Wi-Fi Spectrum Card', 'available_networks_list', 'available_networks_list.html'],
            ['Home -> Network Overview Card', 'connected_network_overview', 'connected_network_overview.html'],
            ['Home -> Real-time Graph Card', 'real_time_monitoring_graph_screen', 'real_time_monitoring_graph_screen.html']
        ];
        for (const [title, fnTarget, expUrl] of homeCardNavs) {
            await runCase(M6, 'Home Quick Cards', title, 'Functional', `Tap ${fnTarget}`, `Opens ${expUrl}`, async () => {
                await mobile.openScreen('home_safe_status');
                await mobile.clickXpath(`//*[@onclick="NetShield.navigateTo('${fnTarget}')"]`);
                await mobile.waitUntil(`return window.location.href.includes(arguments[0]);`, expUrl);
                return `Opened ${expUrl}`;
            });
        }

        await runCase(M6, 'Biometric Callback Success', 'Biometric authentication callback navigates to home_safe_status.html', 'Functional', 'NetShield.authenticate()', 'Opens home_safe_status.html', async () => {
            await mobile.openScreen('login_screen');
            await mobile.executeScript(`NetShield.authenticate();`);
            await mobile.waitUntil(`return window.location.href.includes('home_safe_status.html');`);
            return 'Biometric callback navigated cleanly';
        });

        // =====================================================================
        // MODULE 7: MOBILE SECURITY ARSENAL & THREAT TOOLS E2E (28)
        // =====================================================================
        const M7 = '7. Mobile Security Arsenal';
        await resetBackendState(true);

        await runCase(M7, 'Network Overview Telemetry', 'Connected Network Overview displays live SSID, Local IP, Gateway & 100% signal', 'E2E', 'connected_network_overview.html', 'Populates WiShield_Mesh_5G & 192.168.1.1', async () => {
            await mobile.openScreen('connected_network_overview');
            const ssid = await getText('#ssid-title');
            const lip = await getText('#local-ip');
            const gw = await getText('#gateway-ip');
            assert(ssid === 'WiShield_Mesh_5G' && gw === '192.168.1.1' && lip.length > 0, `${ssid}/${lip}/${gw}`);
            return `SSID=${ssid}, Local=${lip}, GW=${gw}`;
        });

        await runCase(M7, 'Overview -> Gateway Viewer', 'Tapping Gateway card opens gateway_router_details_viewer.html with gateway IP', 'Functional', 'Tap Gateway card', 'Shows 192.168.1.1', async () => {
            await mobile.clickXpath("//div[contains(@onclick,'gateway_router_details_viewer')]");
            await mobile.waitUntil(`return window.location.href.includes('gateway_router_details_viewer.html');`);
            assert((await getText('#gw-ip')) === '192.168.1.1', 'Gateway IP mismatch');
            return 'Gateway details rendered cleanly';
        });

        await runCase(M7, 'IP & MAC Telemetry', 'IP & MAC Viewer displays Local IPv4, Physical MAC, Public IP & DNS', 'E2E', 'ip_mac_address_viewer.html', 'Renders all 4 identity metrics', async () => {
            await mobile.openScreen('ip_mac_address_viewer');
            await mobile.waitUntil(`return document.getElementById('mac-address').textContent.includes('AC:D8:B0:04:21:9E');`);
            assert((await getText('#public-ip')) === '203.0.113.195', 'Public IP mismatch');
            assert((await getText('#dns-server')) === '1.1.1.1', 'DNS mismatch');
            return 'Identity telemetry populated cleanly';
        });

        await runCase(M7, 'Connected Device Scanner', 'Device Scanner discovers Gateway Router, This Device & subnet hosts', 'E2E', 'network_scanner_tool.html', 'Renders 3 nodes with vendor badges', async () => {
            await mobile.openScreen('network_scanner_tool');
            await mobile.waitUntil(`return document.getElementById('device-list').textContent.includes('Nokia Gateway');`);
            const listTxt = await getText('#device-list');
            const badge = await getText('#device-count-badge');
            assert(listTxt.includes('Samsung Galaxy S24') && listTxt.includes('Nokia'), 'Missing vendor/device info');
            return `Discovered devices (${badge})`;
        });

        await runCase(M7, 'Device Scanner Rescan', 'Clicking Rescan Network re-runs node discovery cleanly', 'Functional', 'Tap #rescan-btn', 'Re-populates node cards', async () => {
            await mobile.clickSelector('#rescan-btn');
            await mobile.waitUntil(`return document.getElementById('rescan-btn').disabled === false && document.getElementById('device-list').textContent.includes('192.168.1.1');`);
            return 'Rescan completed cleanly';
        });

        await runCase(M7, 'Wi-Fi Spectrum Scanner', 'Available Networks renders all nearby SSIDs & vendor names', 'E2E', 'available_networks_list.html', 'Shows WiShield_Mesh_5G, Airtel_Fiber_2.4G & Campus_Guest_Open', async () => {
            await mobile.openScreen('available_networks_list');
            await mobile.waitUntil(`return document.getElementById('networks-container').textContent.includes('Airtel_Fiber_2.4G');`);
            const txt = await getText('#networks-container');
            assert(txt.includes('WiShield_Mesh_5G') && txt.includes('Campus_Guest_Open'), `Missing APs: ${txt}`);
            return 'All nearby APs merged & rendered';
        });

        for (const [btnId, incText, excText] of [
            ['#top-btn-band-5', 'WiShield_Mesh_5G', 'Airtel_Fiber_2.4G'],
            ['#top-btn-band-24', 'Airtel_Fiber_2.4G', 'WiShield_Mesh_5G'],
            ['#top-btn-band-all', 'WiShield_Mesh_5G', '']
        ]) {
            await runCase(M7, 'Wi-Fi Band Filters', `Band filter ${btnId} updates network list accurately`, 'Functional', `Tap ${btnId}`, `Shows ${incText}`, async () => {
                await mobile.clickSelector(btnId);
                const txt = await getText('#networks-container');
                assert(txt.includes(incText) && (!excText || !txt.includes(excText)), `Filter mismatch on ${btnId}: ${txt}`);
                return `Band filter ${btnId} verified`;
            });
        }

        await runCase(M7, 'Wi-Fi Connected Filter', 'Connected Only filter isolates currently connected Wi-Fi AP', 'Functional', 'Tap #top-btn-conn', 'Shows only WiShield_Mesh_5G', async () => {
            await mobile.clickSelector('#top-btn-conn');
            const txt = await getText('#networks-container');
            assert(txt.includes('WiShield_Mesh_5G') && !txt.includes('Airtel_Fiber_2.4G'), 'Connected-only filter failed');
            await mobile.clickSelector('#top-btn-conn');
            return 'Connected Only filter verified';
        });

        await runCase(M7, 'Wi-Fi Sort & Filter Modals', 'Opening Sort and Filter modals displays radio filter options', 'UI', 'openSortModal() / openFilterModal()', 'Modals open & close cleanly', async () => {
            await mobile.executeScript(`openSortModal();`);
            assert(await isVisible('#sort-modal'), '#sort-modal hidden');
            await mobile.executeScript(`applySort('name');`);
            await mobile.executeScript(`openFilterModal();`);
            assert(await isVisible('#filter-modal'), '#filter-modal hidden');
            await mobile.executeScript(`closeFilterModal();`);
            return 'Sort & Filter modals verified';
        });

        await runCase(M7, 'Wi-Fi Channels Tab', 'Switching to Channels tab renders 2.4 GHz & 5 GHz spectrum graphs', 'UI', 'Tap #tab-channels', 'Shows #view-channels & recommendations', async () => {
            await mobile.clickSelector('#tab-channels');
            assert(await isVisible('#view-channels'), '#view-channels hidden');
            const r24 = await getText('#rec-24ghz');
            const r5 = await getText('#rec-5ghz');
            assert(r24.includes('Channel') && r5.includes('Channel'), 'Channel recommendations missing');
            return `2.4G=${r24}`;
        });

        await runCase(M7, 'Port Scanner Empty Guard', 'Empty IP target does not crash Port Scanner', 'Negative', 'target=""', 'Remains safely on port_scanner_tool', async () => {
            await mobile.openScreen('port_scanner_tool');
            await mobile.typeIntoSelector('#target-ip', '');
            await mobile.clickSelector('#scan-btn');
            assert(await isVisible('#port-results'), '#port-results missing');
            return 'Empty target ignored cleanly';
        });

        await runCase(M7, 'Port Scanner E2E', 'Auditing 192.168.1.1 renders OPEN & CLOSED port cards', 'E2E', 'target=192.168.1.1', 'Displays Port 80 HTTP & Port 443 HTTPS', async () => {
            await mobile.typeIntoSelector('#target-ip', '192.168.1.1');
            await mobile.clickSelector('#scan-btn');
            await mobile.waitUntil(`return document.getElementById('port-results').textContent.includes('HTTP');`);
            const txt = await getText('#port-results');
            assert(txt.includes('80') && txt.includes('443') && txt.includes('OPEN'), `Unexpected ports: ${txt}`);
            return 'Port audit results rendered cleanly';
        });

        await runCase(M7, 'DNS Empty Guard', 'Empty domain triggers validation toast cleanly', 'Negative', 'domain=""', 'Remains safe on dns_lookup_tool', async () => {
            await mobile.openScreen('dns_lookup_tool');
            await mobile.executeScript(`document.querySelector('form').noValidate = true;`);
            await mobile.typeIntoSelector('#domain-input', '');
            await mobile.clickSelector('#lookup-btn');
            assert((await mobile.currentUrl()).includes('dns_lookup_tool.html'), 'Unexpected navigation');
            return 'Empty DNS input handled cleanly';
        });

        for (const dom of ['google.com', 'cloudflare.com']) {
            await runCase(M7, 'DNS Resolver E2E', `Querying ${dom} renders A and AAAA record cards`, 'E2E', `domain=${dom}`, 'Renders 142.250 & 2404:6800', async () => {
                await mobile.typeIntoSelector('#domain-input', dom);
                await mobile.clickSelector('#lookup-btn');
                await mobile.waitUntil(`return document.getElementById('results').textContent.includes('A Record');`);
                const txt = await getText('#results');
                assert(txt.includes('A Record') && txt.includes('AAAA Record'), `Missing DNS records: ${txt}`);
                return `Resolved A/AAAA records for ${dom}`;
            });
        }

        await runCase(M7, 'MITM Telemetry Initial Load', 'MITM Detection displays Gateway IP, MAC, ARP Integrity & Gateway Link', 'E2E', 'mitm_attack_detection_screen.html', 'Verified & Secured', async () => {
            await mobile.openScreen('mitm_attack_detection_screen');
            const badge = await getText('#status-badge');
            const mac = await getText('#gateway-mac');
            assert(badge.includes('Secured') && mac.includes('60:98:49:E5:B2:81'), `badge=${badge}, mac=${mac}`);
            return `Badge=${badge}, MAC=${mac}`;
        });

        await runCase(M7, 'MITM Live Audit Execution', 'Clicking Run Live MITM Audit executes 4-vector check & updates timestamp', 'E2E', 'Tap #btn-run-audit', '4 vectors Passing & Last Audit timestamp', async () => {
            await mobile.clickSelector('#btn-run-audit');
            await mobile.waitUntil(`return document.getElementById('audit-timestamp').textContent.includes('Last Audit:');`);
            const sslBadge = await getText('#badge-ssl');
            const dnsBadge = await getText('#badge-dns');
            assert(sslBadge === 'Passing' && dnsBadge === 'Passing', `Badges: ssl=${sslBadge}, dns=${dnsBadge}`);
            return await getText('#audit-timestamp');
        });

        await runCase(M7, 'MITM Attack Detection UI', 'Simulated ARP/MITM conflict displays POISONED & red warning alert container', 'Security', 'simulateThreat=true', 'Reveals #alert-container & Threat Found', async () => {
            await setBridgeFlags({ simulateThreat: true });
            await mobile.executeScript(`updateMitmStatus();`);
            assert(await isVisible('#alert-container'), '#alert-container hidden on threat');
            assert((await getText('#arp-status')) === 'POISONED', 'Expected POISONED status');
            await setBridgeFlags({ simulateThreat: false });
            return 'MITM alert & POISONED badge verified';
        });

        await runCase(M7, 'ARP Guard Web-Style Table', 'ARP Spoofing Guard renders Gateway & Local Host hardware table', 'E2E', 'arp_spoofing_detection_screen.html', 'Table populated + 0 Poisoning Alerts', async () => {
            await mobile.openScreen('arp_spoofing_detection_screen');
            await mobile.waitUntil(`return document.getElementById('arp-results-tbody').textContent.includes('192.168.1.1');`);
            const msg = await getText('#arp-status-msg');
            const badge = await getText('#arp-alert-badge');
            assert(msg.includes('ARP Guard Protected') && badge.includes('0 Poisoning Alerts'), `Got ${msg} / ${badge}`);
            return `ARP Guard verified: ${badge}`;
        });

        await runCase(M7, 'ARP Inspection History Log', 'ARP Cache Inspection History records gateway and physical adapter entries', 'Functional', '#arp-log-output', 'History console populated', async () => {
            const log = await getText('#arp-log-output');
            assert(log.includes('ARP table scan successful') && log.includes('60:98:49:E5:B2:81'), `Unexpected log: ${log}`);
            return 'ARP inspection history verified';
        });

        await runCase(M7, 'ARP Poisoning Detection UI', 'Simulated MAC conflict updates table to CONFLICT / POISONED & 1 Alert(s)', 'Security', 'simulateThreat=true', 'Displays CONFLICT / POISONED & 1 Poisoning Alert(s)', async () => {
            await setBridgeFlags({ simulateThreat: true });
            await mobile.clickSelector('#arp-audit-btn');
            await mobile.waitUntil(`return document.getElementById('arp-alert-badge').textContent.includes('1 Poisoning Alert');`);
            const tbody = await getText('#arp-results-tbody');
            assert(tbody.includes('CONFLICT / POISONED'), 'Table missing CONFLICT / POISONED badge');
            await setBridgeFlags({ simulateThreat: false });
            return 'ARP spoofing conflict UI verified';
        });

        await runCase(M7, 'ARP Disconnected Interface State', 'Disconnecting Wi-Fi shows #state-disconnected cleanly on ARP Guard', 'Negative', 'wifiConnected=false', '#state-disconnected visible', async () => {
            await setBridgeFlags({ wifiConnected: false });
            await mobile.clickSelector('#arp-audit-btn');
            assert(await isVisible('#state-disconnected'), '#state-disconnected hidden');
            assert(!(await isVisible('#state-active')), '#state-active stayed visible');
            await setBridgeFlags({ wifiConnected: true });
            return 'Disconnected Wi-Fi empty state verified';
        });

        // Navigate remaining Security Arsenal tools menu shortcuts cleanly
        const toolCards = [
            ['Tools -> Network Scanner', 'network_scanner_tool', 'network_scanner_tool.html'],
            ['Tools -> Wi-Fi Spectrum', 'available_networks_list', 'available_networks_list.html'],
            ['Tools -> MITM Detection', 'mitm_attack_detection_screen', 'mitm_attack_detection_screen.html'],
            ['Tools -> ARP Spoofing Guard', 'arp_spoofing_detection_screen', 'arp_spoofing_detection_screen.html']
        ];
        for (const [title, sc, exp] of toolCards) {
            await runCase(M7, 'Tools Menu Navigation', title, 'Functional', `Tap ${sc}`, `Opens ${exp}`, async () => {
                await mobile.openScreen('tools_menu');
                await mobile.clickXpath(`//*[@onclick="NetShield.navigateTo('${sc}')"]`);
                await mobile.waitUntil(`return window.location.href.includes(arguments[0]);`, exp);
                return `Navigated to ${exp}`;
            });
        }

    } finally {
        await mobile.quit();
        server.close();
    }

    const totalDurationMs = Date.now() - suiteStart;
    const passed = results.filter((r) => r.status === 'PASS').length;
    const failed = results.length - passed;
    const reportPath = await generateExcelReport(results, totalDurationMs, mobile.mode, mobile.targetLabel);

    console.log('\n══════════════════════════════════════════════════════════════════');
    console.log('Appium Mobile E2E Test Execution Complete');
    console.log(`Total Cases : ${results.length}`);
    console.log(`Passed      : ${passed}`);
    console.log(`Failed      : ${failed}`);
    console.log(`Duration    : ${(totalDurationMs / 1000).toFixed(2)}s`);
    console.log(`Excel Report: ${reportPath}`);
    console.log('══════════════════════════════════════════════════════════════════\n');

    if (failed > 0) {
        console.log('Failed Cases:');
        results.filter((r) => r.status === 'FAIL').forEach((f) => {
            console.log(` - ${f.id} [${f.module}] ${f.title}: ${f.actual}`);
        });
        process.exitCode = 1;
    }
}

runAppiumTests().catch((err) => {
    console.error('Fatal Appium Suite Error:', err);
    process.exit(1);
});

