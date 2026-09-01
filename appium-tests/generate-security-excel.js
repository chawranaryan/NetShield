/**
 * NetShield Security Assessment — Excel Report Generator
 * Generates: endpoint-inventory.xlsx, findings.xlsx
 * Run: node generate-security-reports.js
 */

const ExcelJS = require('exceljs');
const path    = require('path');
const fs      = require('fs');

const OUT_DIR = __dirname;

// ─── Color palette ──────────────────────────────────────────────────────────
const COLORS = {
  critical : { bg: 'FFFF0000', fg: 'FFFFFFFF' },
  high     : { bg: 'FFFF6600', fg: 'FFFFFFFF' },
  medium   : { bg: 'FFFFFF00', fg: 'FF000000' },
  low      : { bg: 'FF00AA00', fg: 'FFFFFFFF' },
  header   : { bg: 'FF1A1A2E', fg: 'FFFFFFFF' },
  subhdr   : { bg: 'FF16213E', fg: 'FFCCCCCC' },
  accent   : { bg: 'FF0F3460', fg: 'FFFFFFFF' },
  rowEven  : { bg: 'FFF5F5F5', fg: 'FF000000' },
  rowOdd   : { bg: 'FFFFFFFF', fg: 'FF000000' },
};

function headerStyle(bg, fg) {
  return {
    font: { bold: true, color: { argb: fg }, size: 11 },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } },
    alignment: { vertical: 'middle', horizontal: 'center', wrapText: true },
    border: {
      top:    { style: 'thin', color: { argb: 'FF888888' } },
      left:   { style: 'thin', color: { argb: 'FF888888' } },
      bottom: { style: 'thin', color: { argb: 'FF888888' } },
      right:  { style: 'thin', color: { argb: 'FF888888' } },
    }
  };
}

function cellStyle(bg, fg, wrap = true) {
  return {
    font: { color: { argb: fg }, size: 10 },
    fill: { type: 'pattern', pattern: 'solid', fgColor: { argb: bg } },
    alignment: { vertical: 'top', horizontal: 'left', wrapText: wrap },
    border: {
      top:    { style: 'hair', color: { argb: 'FFCCCCCC' } },
      left:   { style: 'hair', color: { argb: 'FFCCCCCC' } },
      bottom: { style: 'hair', color: { argb: 'FFCCCCCC' } },
      right:  { style: 'hair', color: { argb: 'FFCCCCCC' } },
    }
  };
}

function sevStyle(sev) {
  const s = sev.toUpperCase();
  if (s === 'CRITICAL') return cellStyle(COLORS.critical.bg, COLORS.critical.fg, false);
  if (s === 'HIGH')     return cellStyle(COLORS.high.bg,     COLORS.high.fg,     false);
  if (s === 'MEDIUM')   return cellStyle(COLORS.medium.bg,   COLORS.medium.fg,   false);
  return                       cellStyle(COLORS.low.bg,      COLORS.low.fg,      false);
}

// ─── DATA ────────────────────────────────────────────────────────────────────

const FINDINGS = [
  {
    id: 'FINDING-001', severity: 'CRITICAL',
    type: 'Hardcoded Credentials',
    file: 'backend/config.php:19',
    endpoint: 'N/A',
    description: 'Gmail App Password "byzo pmkp zaxr cntj" hardcoded as fallback in config.php.',
    exploitation: 'Anyone with repo access can extract live Gmail credentials. Used for phishing, spam, or Google account pivot.',
    impact: 'Live SMTP credential exposure. Email account compromise. Reputational damage.',
    fix: 'Revoke credential immediately. Use env vars only (NETSHIELD_SMTP_PASS). Remove all hardcoded fallback secrets.',
  },
  {
    id: 'FINDING-002', severity: 'CRITICAL',
    type: 'Authentication Bypass',
    file: 'backend/auth_api.php:235-241',
    endpoint: 'POST /auth_api.php?action=verify_otp',
    description: 'The verify_otp case returns success=true for any non-empty OTP without querying the database.',
    exploitation: 'Attacker submits any OTP value for any email → receives success. 2FA completely bypassed.',
    impact: 'Full account takeover for any registered email. 2FA is non-functional.',
    fix: 'Implement database OTP lookup matching the logic in verify_otp.php before returning success.',
  },
  {
    id: 'FINDING-003', severity: 'CRITICAL',
    type: 'Missing Authentication',
    file: 'backend/auth_api.php, alerts_api.php, upload_log.php, wifi_api.php',
    endpoint: 'All endpoints',
    description: 'No session tokens issued post-login. All sensitive operations accept only an email address with no proof of identity.',
    exploitation: 'Any attacker knowing a victim email can reset password, clear alerts, poison logs.',
    impact: 'Complete loss of data integrity and confidentiality. Zero access control.',
    fix: 'Issue cryptographic session tokens on OTP verification. Validate token on every authenticated request via middleware.',
  },
  {
    id: 'FINDING-004', severity: 'CRITICAL',
    type: 'SQL Injection',
    file: 'backend/upload_log.php:42-46',
    endpoint: 'POST /upload_log.php',
    description: 'Raw SQL string interpolation with unescaped user-supplied variables in MySQL branch.',
    exploitation: 'Inject SQL payload via id/event/description fields. Execute DROP TABLE, SELECT * FROM users, etc.',
    impact: 'Full database compromise. User data exfiltration. Potential RCE via FILE privilege.',
    fix: 'Replace raw SQL with prepared statements using bind_param() matching the PDO branch pattern.',
  },
  {
    id: 'FINDING-005', severity: 'CRITICAL',
    type: 'Hardcoded API Key / Auth Bypass',
    file: 'backend/config.php:25, tools_api.php:23',
    endpoint: 'All /tools_api.php endpoints',
    description: 'Default API key "netshield-dev-key-change-me" hardcoded. tools_api.php skips auth check if default key is present.',
    exploitation: 'No API key required in default deployment. Unrestricted access to ping/port-scan/DNS tools.',
    impact: 'Unrestricted network reconnaissance. Internal network mapping. SSRF facilitation.',
    fix: 'Generate random API key (bin2hex(random_bytes(32))). Enforce key unconditionally. Use env var.',
  },
  {
    id: 'FINDING-006', severity: 'HIGH',
    type: 'Dangerous CORS Configuration',
    file: 'All PHP files:7',
    endpoint: 'All endpoints',
    description: 'Access-Control-Allow-Origin: * set on every endpoint including auth and data-modifying ones.',
    exploitation: 'Malicious website sends cross-origin requests to clear alerts, modify data on behalf of victim.',
    impact: 'Cross-origin data access. CSRF facilitation. Unauthorized mutations from any web origin.',
    fix: 'Restrict CORS to specific trusted origins. Validate HTTP_ORIGIN server-side.',
  },
  {
    id: 'FINDING-007', severity: 'HIGH',
    type: 'Command Injection Risk / exec() Usage',
    file: 'backend/wifi_api.php, get_logs.php, tools_api.php',
    endpoint: 'wifi_api.php (get_scans, get_connected_network)',
    description: 'Multiple exec() calls for netsh/ipconfig/arp/getmac. User-controlled host in ping sanitized but pattern is fragile.',
    exploitation: 'Future code changes or regex bypass in ping host could lead to arbitrary command execution.',
    impact: 'Potential full server RCE. OS command execution with PHP worker privileges.',
    fix: 'Disable exec() in php.ini. Move system calls to sandboxed microservice. Use strict FILTER_VALIDATE_IP.',
  },
  {
    id: 'FINDING-008', severity: 'HIGH',
    type: 'Missing Rate Limiting / Brute-Force',
    file: 'backend/auth_api.php, send_otp.php, verify_otp.php',
    endpoint: 'POST /auth_api.php, /send_otp.php, /verify_otp.php',
    description: 'OTP_MAX_REQUESTS_PER_WINDOW defined in config.php but never enforced. No login throttling or lockout.',
    exploitation: 'Script 6-digit OTP brute-force (~1M requests). Enumerate valid emails via distinct error messages.',
    impact: 'Account takeover via OTP brute-force. Email flooding/spam. User enumeration.',
    fix: 'Implement and enforce the existing OTP_MAX_REQUESTS_PER_WINDOW constants. Add progressive delays.',
  },
  {
    id: 'FINDING-009', severity: 'HIGH',
    type: 'Cleartext HTTP in Production',
    file: 'AndroidManifest.xml:30, network_security_config.xml:19, build.gradle.kts:24,32',
    endpoint: 'All API endpoints (Android client)',
    description: 'Both release and debug builds use HTTP. base-config allows cleartext globally. Release API_BASE_URL uses http://.',
    exploitation: 'MITM on same Wi-Fi captures all credentials, OTPs, session data in plaintext.',
    impact: 'Complete interception of authentication flow. Credential theft. Session hijacking. Ironic for a security app.',
    fix: 'Deploy backend with HTTPS. Change all API_BASE_URL to https://. Remove global cleartext permissions.',
  },
  {
    id: 'FINDING-010', severity: 'HIGH',
    type: 'Broken Password Reset',
    file: 'backend/auth_api.php:243-272',
    endpoint: 'POST /auth_api.php?action=reset_password',
    description: 'Password reset updates DB directly for any email with no OTP verification, no current password, no session check.',
    exploitation: 'POST reset_password with victim email + attacker password → victim account taken over instantly.',
    impact: 'Account takeover for any user. Permanent access denial to legitimate users.',
    fix: 'Require valid unexpired VERIFIED OTP record before allowing password update.',
  },
  {
    id: 'FINDING-011', severity: 'MEDIUM',
    type: 'Insecure TLS Configuration',
    file: 'backend/mailer.php:113-117',
    endpoint: 'N/A (SMTP)',
    description: 'SMTP connection has verify_peer=false, verify_peer_name=false, allow_self_signed=true.',
    exploitation: 'MITM on SMTP connection intercepts OTP codes and SMTP credentials during transmission.',
    impact: 'OTP codes and SMTP password exposed to network-level attacker.',
    fix: 'Enable verify_peer=true, verify_peer_name=true, allow_self_signed=false with valid CA bundle.',
  },
  {
    id: 'FINDING-012', severity: 'MEDIUM',
    type: 'Weak Random Number Generation',
    file: 'backend/auth_api.php:119,193; send_otp.php:101',
    endpoint: 'OTP generation',
    description: 'mt_rand() (Mersenne Twister) used for OTP generation. Not cryptographically secure.',
    exploitation: 'After observing multiple OTPs, attacker can recover MT seed and predict future OTPs.',
    impact: 'OTP predictability. Account takeover via predicted OTP.',
    fix: 'Replace mt_rand() with random_int(0, 999999) which uses OS CSPRNG.',
  },
  {
    id: 'FINDING-013', severity: 'MEDIUM',
    type: 'Error Message Information Disclosure',
    file: 'backend/send_otp.php:107-120',
    endpoint: 'POST /send_otp.php',
    description: 'Raw MySQL error messages including query text returned in API responses.',
    exploitation: 'Trigger errors to extract DB schema, table names, column names, MySQL version.',
    impact: 'Database schema disclosed. Aids targeted SQL injection construction.',
    fix: 'Log errors server-side (error_log()). Return generic "internal error" messages to clients.',
  },
  {
    id: 'FINDING-014', severity: 'MEDIUM',
    type: 'SSRF / External HTTP Request',
    file: 'backend/tools_api.php:255-273',
    endpoint: 'GET /tools_api.php?action=speed_test',
    description: 'Server makes outbound HTTP (not HTTPS) request to ip-api.com, leaking server IP to third party.',
    exploitation: 'Pattern risk for SSRF if URL becomes user-controlled. Server IP disclosure.',
    impact: 'Server IP leakage to third-party. Infrastructure fingerprinting.',
    fix: 'Use HTTPS for ip-api.com. Cache responses. Apply egress filtering.',
  },
  {
    id: 'FINDING-015', severity: 'MEDIUM',
    type: 'Missing Input Validation',
    file: 'backend/upload_log.php:25-33',
    endpoint: 'POST /upload_log.php',
    description: 'No allowlist validation on severity, icon, color, resolved fields. Arbitrary data accepted.',
    exploitation: 'Inject false log entries to hide real security events. Potential XSS if rendered in web UI.',
    impact: 'Log tampering. Security event obfuscation. Possible stored XSS.',
    fix: 'Validate severity against allowlist. Sanitize all string fields. Validate boolean fields explicitly.',
  },
  {
    id: 'FINDING-016', severity: 'MEDIUM',
    type: 'Missing Security Headers',
    file: 'All PHP files',
    endpoint: 'All endpoints',
    description: 'X-Content-Type-Options, X-Frame-Options, HSTS, CSP, Referrer-Policy all absent.',
    exploitation: 'Enables clickjacking, MIME-sniffing attacks, downgrade attacks.',
    impact: 'Defense-in-depth weakened. Clickjacking possible. Browser protections bypassed.',
    fix: 'Add all recommended security headers in a centralized bootstrap/middleware file.',
  },
  {
    id: 'FINDING-017', severity: 'MEDIUM',
    type: 'Insecure Android Backup',
    file: 'app/src/main/AndroidManifest.xml:22',
    endpoint: 'N/A (Android config)',
    description: 'android:allowBackup="true" permits ADB backup of app data including SharedPreferences and caches.',
    exploitation: 'Physical device access + adb backup → extract user session data, cached credentials.',
    impact: 'User data extractable via ADB. Cached auth data compromised.',
    fix: 'Set android:allowBackup="false" or configure data_extraction_rules.xml to exclude sensitive data.',
  },
  {
    id: 'FINDING-018', severity: 'LOW',
    type: 'User Enumeration',
    file: 'backend/auth_api.php:182-185',
    endpoint: 'POST /auth_api.php?action=login',
    description: 'Distinct error messages for "Account not found" vs "Incorrect password" enable email enumeration.',
    exploitation: 'Test emails against login endpoint. Different responses reveal registered vs. unregistered accounts.',
    impact: 'Valid email list extraction. Aids targeted phishing and credential stuffing.',
    fix: 'Use uniform error message: "Invalid email or password." for both failure cases.',
  },
  {
    id: 'FINDING-019', severity: 'LOW',
    type: 'Insecure File Storage',
    file: 'backend/db_connect.php:18',
    endpoint: 'N/A (Server config)',
    description: 'SQLite fallback DB stored in web root at backend/netshield.sqlite. Potentially directly downloadable.',
    exploitation: 'GET /backend/netshield.sqlite → download entire user database.',
    impact: 'Full user database (emails, password hashes) downloadable. Complete data breach.',
    fix: 'Store SQLite outside web root. Add .htaccess rule: "deny from all" for *.sqlite files.',
  },
  {
    id: 'FINDING-020', severity: 'LOW',
    type: 'Weak ID Generation',
    file: 'backend/alerts_api.php:92',
    endpoint: 'POST /alerts_api.php?action=add_alert',
    description: 'Alert IDs generated as ALT-{100-999} via mt_rand — only 900 possible values. Easily guessable.',
    exploitation: 'Enumerate alert IDs to find and resolve/modify specific alerts without knowing them.',
    impact: 'Alert manipulation. Security alert tampering.',
    fix: 'Use bin2hex(random_bytes(8)) for unguessable IDs.',
  },
];

const ENDPOINTS = [
  { endpoint: '/index.php', method: 'GET', auth: 'No', roles: 'Public', file: 'backend/index.php', notes: 'Health check only' },
  { endpoint: '/auth_api.php?action=signup', method: 'POST', auth: 'No', roles: 'Public', file: 'backend/auth_api.php', notes: 'Creates user account + sends OTP' },
  { endpoint: '/auth_api.php?action=login', method: 'POST', auth: 'No', roles: 'Public', file: 'backend/auth_api.php', notes: 'Validates credentials + sends OTP' },
  { endpoint: '/auth_api.php?action=verify_otp', method: 'POST', auth: 'No', roles: 'Public', file: 'backend/auth_api.php', notes: '⚠️ OTP check bypassed — returns success for any value' },
  { endpoint: '/auth_api.php?action=reset_password', method: 'POST', auth: 'None (should require OTP)', roles: 'Any', file: 'backend/auth_api.php', notes: '🔴 No authentication check' },
  { endpoint: '/auth_api.php?action=update_pwd', method: 'POST', auth: 'None (should require session)', roles: 'Authenticated', file: 'backend/auth_api.php', notes: '🔴 No authentication check' },
  { endpoint: '/auth_api.php?action=update_profile', method: 'POST', auth: 'None (should require session)', roles: 'Authenticated', file: 'backend/auth_api.php', notes: '🔴 No authentication check' },
  { endpoint: '/send_otp.php', method: 'POST', auth: 'No', roles: 'Public', file: 'backend/send_otp.php', notes: 'OTP generation — no rate limit' },
  { endpoint: '/verify_otp.php', method: 'POST', auth: 'No', roles: 'Public', file: 'backend/verify_otp.php', notes: 'OTP validation — correct implementation' },
  { endpoint: '/alerts_api.php?action=get_alerts', method: 'GET/POST', auth: 'No', roles: 'Any', file: 'backend/alerts_api.php', notes: 'Returns all alerts for any user' },
  { endpoint: '/alerts_api.php?action=add_alert', method: 'POST', auth: 'No', roles: 'Any', file: 'backend/alerts_api.php', notes: '🔴 Any actor can inject alerts' },
  { endpoint: '/alerts_api.php?action=resolve_alert', method: 'POST', auth: 'No', roles: 'Any', file: 'backend/alerts_api.php', notes: '🔴 Any actor can resolve any alert' },
  { endpoint: '/alerts_api.php?action=clear_alerts', method: 'POST', auth: 'No', roles: 'Any', file: 'backend/alerts_api.php', notes: '🔴 Any actor can wipe all alerts' },
  { endpoint: '/wifi_api.php?action=get_scans', method: 'GET/POST', auth: 'No', roles: 'Any', file: 'backend/wifi_api.php', notes: 'Returns Wi-Fi scan data' },
  { endpoint: '/wifi_api.php?action=sync_scan', method: 'POST', auth: 'No', roles: 'Any', file: 'backend/wifi_api.php', notes: 'Accepts scan data for any email' },
  { endpoint: '/wifi_api.php?action=get_analytics', method: 'GET', auth: 'No', roles: 'Public', file: 'backend/wifi_api.php', notes: 'Static analytics response' },
  { endpoint: '/wifi_api.php?action=get_connected_network', method: 'GET', auth: 'No', roles: 'Any', file: 'backend/wifi_api.php', notes: 'Runs OS commands server-side' },
  { endpoint: '/tools_api.php?action=health_check', method: 'GET', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Default key bypasses check' },
  { endpoint: '/tools_api.php?action=ping', method: 'POST', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Server-side ICMP/TCP ping' },
  { endpoint: '/tools_api.php?action=dns_lookup', method: 'POST', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Server-side DNS resolution' },
  { endpoint: '/tools_api.php?action=port_scan', method: 'POST', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Server-side port scanner' },
  { endpoint: '/tools_api.php?action=speed_test', method: 'GET', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Makes outbound HTTP to ip-api.com' },
  { endpoint: '/tools_api.php?action=mitm_audit', method: 'POST', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Runs ARP table check via exec()' },
  { endpoint: '/tools_api.php?action=deep_analysis', method: 'GET', auth: 'API Key (bypassable)', roles: 'Any', file: 'backend/tools_api.php', notes: 'Returns static analysis result' },
  { endpoint: '/get_logs.php', method: 'GET/POST', auth: 'No', roles: 'Public', file: 'backend/get_logs.php', notes: 'Returns all threat logs' },
  { endpoint: '/upload_log.php', method: 'POST', auth: 'No', roles: 'Any', file: 'backend/upload_log.php', notes: '🔴 SQL Injection vulnerability (MySQL branch)' },
];

const DEPS = [
  { name: 'Custom SMTP Mailer', type: 'PHP Custom', version: 'N/A', cve: 'N/A', risk: 'MEDIUM', notes: 'Not battle-tested. SSL verification disabled.' },
  { name: 'PHP mysqli', type: 'PHP Built-in', version: 'System PHP', cve: 'Monitor PHP CVEs', risk: 'LOW', notes: 'Keep PHP runtime updated.' },
  { name: 'PHP PDO', type: 'PHP Built-in', version: 'System PHP', cve: 'Monitor PHP CVEs', risk: 'LOW', notes: 'Keep PHP runtime updated.' },
  { name: 'ip-api.com service', type: 'External HTTP API', version: 'N/A', cve: 'N/A', risk: 'MEDIUM', notes: 'HTTP (not HTTPS). Server IP leakage.' },
  { name: 'mt_rand() OTP', type: 'PHP Built-in', version: 'N/A', cve: 'CWE-338', risk: 'HIGH', notes: 'Not cryptographically secure. Replace with random_int().' },
  { name: 'androidx.core.ktx', type: 'Android', version: 'BOM latest', cve: 'Monitor', risk: 'LOW', notes: 'Keep at latest stable via BOM.' },
  { name: 'androidx.webkit', type: 'Android', version: 'Direct dep', cve: 'WebView CVEs frequent', risk: 'MEDIUM', notes: 'WebView is high-value attack surface. Always update.' },
  { name: 'androidx.biometric', type: 'Android', version: 'Direct dep', cve: 'Low', risk: 'LOW', notes: 'Well-maintained Google library.' },
  { name: 'androidx.compose.bom', type: 'Android', version: 'BOM latest', cve: 'Monitor', risk: 'LOW', notes: 'Compose BOM manages all Compose dep versions.' },
];

const RISK_SUMMARY = [
  { category: 'Authentication',              critical: 1, high: 1, medium: 1, low: 0, score: '5/20',  status: 'FAILING' },
  { category: 'Authorization / Access Control', critical: 1, high: 1, medium: 0, low: 0, score: '0/20', status: 'CRITICAL' },
  { category: 'Transport Security',          critical: 0, high: 2, medium: 1, low: 0, score: '2/15',  status: 'FAILING' },
  { category: 'Input Validation / Injection',critical: 1, high: 0, medium: 1, low: 0, score: '5/15',  status: 'FAILING' },
  { category: 'Cryptography',               critical: 1, high: 0, medium: 1, low: 0, score: '5/10',  status: 'PARTIAL' },
  { category: 'Sensitive Data Handling',     critical: 1, high: 0, medium: 1, low: 1, score: '0/10',  status: 'CRITICAL' },
  { category: 'Configuration Security',      critical: 0, high: 1, medium: 2, low: 2, score: '5/10',  status: 'FAILING' },
  { category: 'TOTAL',                       critical: 5, high: 5, medium: 7, low: 3, score: '22/100', status: 'CRITICALLY INSECURE' },
];

// ─── BUILD WORKBOOK ──────────────────────────────────────────────────────────

async function buildFindings() {
  const wb = new ExcelJS.Workbook();
  wb.creator  = 'NetShield Security Assessment';
  wb.created  = new Date();

  // ── Sheet 1: Security Findings ────────────────────────────────────────────
  const ws1 = wb.addWorksheet('Security Findings', { views: [{ state: 'frozen', ySplit: 2 }] });
  ws1.columns = [
    { key: 'id',          width: 14 },
    { key: 'severity',    width: 12 },
    { key: 'type',        width: 28 },
    { key: 'file',        width: 40 },
    { key: 'endpoint',    width: 38 },
    { key: 'description', width: 55 },
    { key: 'exploitation',width: 55 },
    { key: 'impact',      width: 45 },
    { key: 'fix',         width: 55 },
  ];

  // Title row
  ws1.mergeCells('A1:I1');
  const title1 = ws1.getCell('A1');
  title1.value = '🛡️  NetShield Security Assessment — Vulnerability Findings';
  title1.style = { ...headerStyle(COLORS.header.bg, COLORS.header.fg), font: { bold: true, size: 14, color: { argb: COLORS.header.fg } } };
  ws1.getRow(1).height = 30;

  // Header row
  const hdrs1 = ['Finding ID','Severity','Vulnerability Type','File / Line','Endpoint','Description','Exploitation Scenario','Impact','Recommended Fix'];
  const hrow1 = ws1.getRow(2);
  hdrs1.forEach((h, i) => {
    const c = hrow1.getCell(i + 1);
    c.value = h;
    c.style = headerStyle(COLORS.accent.bg, COLORS.accent.fg);
  });
  hrow1.height = 25;

  FINDINGS.forEach((f, idx) => {
    const r = ws1.addRow([f.id, f.severity, f.type, f.file, f.endpoint, f.description, f.exploitation, f.impact, f.fix]);
    r.height = 80;
    const bg = idx % 2 === 0 ? COLORS.rowEven.bg : COLORS.rowOdd.bg;
    r.eachCell((cell, colNum) => {
      if (colNum === 2) { cell.style = sevStyle(f.severity); }
      else              { cell.style = cellStyle(bg, '00000000'); }
    });
  });

  ws1.autoFilter = { from: 'A2', to: 'I2' };

  // ── Sheet 2: Endpoint Inventory ──────────────────────────────────────────
  const ws2 = wb.addWorksheet('Endpoint Inventory', { views: [{ state: 'frozen', ySplit: 2 }] });
  ws2.columns = [
    { key: 'endpoint', width: 46 },
    { key: 'method',   width: 12 },
    { key: 'auth',     width: 30 },
    { key: 'roles',    width: 24 },
    { key: 'file',     width: 30 },
    { key: 'notes',    width: 50 },
  ];

  ws2.mergeCells('A1:F1');
  const title2 = ws2.getCell('A1');
  title2.value = '🗺️  NetShield API Endpoint Inventory';
  title2.style = { ...headerStyle(COLORS.header.bg, COLORS.header.fg), font: { bold: true, size: 14, color: { argb: COLORS.header.fg } } };
  ws2.getRow(1).height = 30;

  const hdrs2 = ['Endpoint','HTTP Method','Authentication Required','Expected Roles','Controller / File','Security Notes'];
  const hrow2 = ws2.getRow(2);
  hdrs2.forEach((h, i) => {
    const c = hrow2.getCell(i + 1);
    c.value = h;
    c.style = headerStyle(COLORS.accent.bg, COLORS.accent.fg);
  });
  hrow2.height = 25;

  ENDPOINTS.forEach((e, idx) => {
    const r = ws2.addRow([e.endpoint, e.method, e.auth, e.roles, e.file, e.notes]);
    r.height = 30;
    const bg = idx % 2 === 0 ? COLORS.rowEven.bg : COLORS.rowOdd.bg;
    r.eachCell(cell => { cell.style = cellStyle(bg, '00000000', false); });
  });

  ws2.autoFilter = { from: 'A2', to: 'F2' };

  // ── Sheet 3: Dependency Vulnerabilities ──────────────────────────────────
  const ws3 = wb.addWorksheet('Dependency Vulnerabilities', { views: [{ state: 'frozen', ySplit: 2 }] });
  ws3.columns = [
    { key: 'name',    width: 30 },
    { key: 'type',    width: 18 },
    { key: 'version', width: 18 },
    { key: 'cve',     width: 22 },
    { key: 'risk',    width: 12 },
    { key: 'notes',   width: 55 },
  ];

  ws3.mergeCells('A1:F1');
  const title3 = ws3.getCell('A1');
  title3.value = '📦  NetShield Dependency & Supply Chain Risk Report';
  title3.style = { ...headerStyle(COLORS.header.bg, COLORS.header.fg), font: { bold: true, size: 14, color: { argb: COLORS.header.fg } } };
  ws3.getRow(1).height = 30;

  const hdrs3 = ['Dependency / Component','Type','Version','Known CVE / CWE','Risk Level','Notes & Actions'];
  const hrow3 = ws3.getRow(2);
  hdrs3.forEach((h, i) => {
    const c = hrow3.getCell(i + 1);
    c.value = h;
    c.style = headerStyle(COLORS.accent.bg, COLORS.accent.fg);
  });
  hrow3.height = 25;

  DEPS.forEach((d, idx) => {
    const r = ws3.addRow([d.name, d.type, d.version, d.cve, d.risk, d.notes]);
    r.height = 30;
    const bg = idx % 2 === 0 ? COLORS.rowEven.bg : COLORS.rowOdd.bg;
    r.eachCell((cell, colNum) => {
      if (colNum === 5) { cell.style = sevStyle(d.risk); }
      else              { cell.style = cellStyle(bg, '00000000', false); }
    });
  });

  // ── Sheet 4: Risk Summary ────────────────────────────────────────────────
  const ws4 = wb.addWorksheet('Risk Summary', { views: [{ state: 'frozen', ySplit: 2 }] });
  ws4.columns = [
    { key: 'category', width: 35 },
    { key: 'critical', width: 12 },
    { key: 'high',     width: 12 },
    { key: 'medium',   width: 12 },
    { key: 'low',      width: 12 },
    { key: 'score',    width: 14 },
    { key: 'status',   width: 22 },
  ];

  ws4.mergeCells('A1:G1');
  const title4 = ws4.getCell('A1');
  title4.value = '📊  NetShield Security Risk Summary Dashboard';
  title4.style = { ...headerStyle(COLORS.header.bg, COLORS.header.fg), font: { bold: true, size: 14, color: { argb: COLORS.header.fg } } };
  ws4.getRow(1).height = 30;

  const hdrs4 = ['Security Category','Critical','High','Medium','Low','Score','Status'];
  const hrow4 = ws4.getRow(2);
  hdrs4.forEach((h, i) => {
    const c = hrow4.getCell(i + 1);
    c.value = h;
    c.style = headerStyle(COLORS.accent.bg, COLORS.accent.fg);
  });
  hrow4.height = 25;

  RISK_SUMMARY.forEach((row, idx) => {
    const r = ws4.addRow([row.category, row.critical, row.high, row.medium, row.low, row.score, row.status]);
    r.height = 28;
    const isTotal = row.category === 'TOTAL';
    const bg = isTotal ? COLORS.header.bg : (idx % 2 === 0 ? COLORS.rowEven.bg : COLORS.rowOdd.bg);
    const fg = isTotal ? COLORS.header.fg : '00000000';
    r.eachCell((cell, colNum) => {
      if (colNum === 2 && row.critical > 0) cell.style = { ...cellStyle(COLORS.critical.bg, COLORS.critical.fg, false), alignment: { horizontal: 'center', vertical: 'middle' } };
      else if (colNum === 3 && row.high > 0) cell.style = { ...cellStyle(COLORS.high.bg, COLORS.high.fg, false), alignment: { horizontal: 'center', vertical: 'middle' } };
      else if (colNum === 4 && row.medium > 0) cell.style = { ...cellStyle(COLORS.medium.bg, COLORS.medium.fg, false), alignment: { horizontal: 'center', vertical: 'middle' } };
      else if (colNum === 5 && row.low > 0) cell.style = { ...cellStyle(COLORS.low.bg, COLORS.low.fg, false), alignment: { horizontal: 'center', vertical: 'middle' } };
      else cell.style = { ...cellStyle(bg, fg, false), alignment: { horizontal: colNum > 1 ? 'center' : 'left', vertical: 'middle' } };
    });
    if (isTotal) { r.font = { bold: true }; }
  });

  // Overall score callout
  ws4.addRow([]);
  const scoreRow = ws4.addRow(['🏆 OVERALL SECURITY SCORE', '', '', '', '', '22 / 100', '⚠️ CRITICALLY INSECURE']);
  scoreRow.height = 35;
  scoreRow.eachCell(cell => {
    cell.style = { ...headerStyle(COLORS.critical.bg, COLORS.critical.fg), font: { bold: true, size: 13, color: { argb: COLORS.critical.fg } } };
  });

  const filePath = path.join(OUT_DIR, 'findings.xlsx');
  await wb.xlsx.writeFile(filePath);
  console.log('✅ findings.xlsx generated:', filePath);
}

async function buildEndpointInventory() {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'NetShield Security Assessment';
  wb.created = new Date();

  const ws = wb.addWorksheet('API Endpoint Inventory', { views: [{ state: 'frozen', ySplit: 2 }] });
  ws.columns = [
    { key: 'endpoint',    width: 48 },
    { key: 'method',      width: 12 },
    { key: 'auth',        width: 32 },
    { key: 'roles',       width: 26 },
    { key: 'file',        width: 32 },
    { key: 'notes',       width: 54 },
  ];

  ws.mergeCells('A1:F1');
  const title = ws.getCell('A1');
  title.value = '🗺️  NetShield — Full API Endpoint Inventory';
  title.style = { ...headerStyle(COLORS.header.bg, COLORS.header.fg), font: { bold: true, size: 14, color: { argb: COLORS.header.fg } } };
  ws.getRow(1).height = 30;

  const hdrs = ['API Endpoint','HTTP Method','Authentication Required','Expected Roles','Controller / File','Security Notes'];
  const hrow = ws.getRow(2);
  hdrs.forEach((h, i) => {
    const c = hrow.getCell(i + 1);
    c.value = h;
    c.style = headerStyle(COLORS.accent.bg, COLORS.accent.fg);
  });
  hrow.height = 25;

  ENDPOINTS.forEach((e, idx) => {
    const r = ws.addRow([e.endpoint, e.method, e.auth, e.roles, e.file, e.notes]);
    r.height = 30;
    const isRisk = e.notes.includes('🔴') || e.auth.includes('None');
    const bg = isRisk ? 'FFFFF0F0' : (idx % 2 === 0 ? COLORS.rowEven.bg : COLORS.rowOdd.bg);
    r.eachCell(cell => { cell.style = cellStyle(bg, '00000000', false); });
  });

  ws.autoFilter = { from: 'A2', to: 'F2' };

  const filePath = path.join(OUT_DIR, 'endpoint-inventory.xlsx');
  await wb.xlsx.writeFile(filePath);
  console.log('✅ endpoint-inventory.xlsx generated:', filePath);
}

(async () => {
  console.log('🛡️  NetShield Security Report Excel Generator');
  console.log('📂 Output directory:', OUT_DIR);
  await buildFindings();
  await buildEndpointInventory();
  console.log('\n✅ All security Excel reports generated successfully!');
  console.log('   → findings.xlsx         (4 sheets: Findings, Endpoints, Dependencies, Risk Summary)');
  console.log('   → endpoint-inventory.xlsx (dedicated endpoint inventory)');
})();
