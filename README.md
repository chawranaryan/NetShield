# NetShield / WiShield — Zero-Trust Network Security & Diagnostics Suite

NetShield (WiShield) is a full-stack network security monitoring and diagnostics platform consisting of a **Native Android (Kotlin + WebView) application**, a **Web Security Console**, and a **hardened PHP REST/JSON backend** with OTP-verified authentication, Wi-Fi spectrum scanning, ARP spoofing protection, MITM inspection, port/DNS diagnostics, and real-time threat alerting.

---

## Project Architecture

| Component | Path | Technology |
| --- | --- | --- |
| **Android Mobile App** | [`app/`](app) | Kotlin, WebView UI (`app/src/main/assets/`), `ApiClient.kt`, `MainActivity.kt`, `WifiScanManager.kt` |
| **Web Security Console** | [`web_app/`](web_app) | HTML5, CSS3, Vanilla JS (`web_app/app.js`, `web_app/config.js`) |
| **Backend API** | [`backend/`](backend) & [`web_app/backend/`](web_app/backend) | PHP 8.2+, MySQL (`mysqli`) / non-webroot SQLite (`storage/netshield.sqlite`), HMAC-SHA256 JWT + HttpOnly cookies |
| **Web E2E Tests** | [`selenium-tests/`](selenium-tests) | Selenium WebDriver (Chrome Headless) + ExcelJS (304 automated test cases) |
| **Mobile E2E Tests** | [`appium-tests/`](appium-tests) | Appium / WebdriverIO + Android WebView Emulation + ExcelJS (303 automated test cases) |
| **Security Assessment** | [`Vulnerability Test Results/`](Vulnerability%20Test%20Results) | Stack-aware SAST, endpoint inventory, live non-destructive DAST, Markdown & Excel generators |
| **Baseline Load Testing** | [`load-tests/`](load-tests) | Concurrent virtual-user HTTP load test runner (`100 VUs` / `60s`) + Excel/JSON reporter |
| **CI/CD Workflows** | [`.github/workflows/`](.github/workflows) | GitHub Actions pipelines for all 4 test suites + security scanners + Excel artifact bundles |

---

## Security Architecture & Hardening (`100 / 100`)

- **Authentication & Sessions:** Password hashing (`PASSWORD_BCRYPT`), cryptographically random 6-digit OTPs hashed with expiry (5 minutes, max 5 attempts, 120s resend cooldown), and stateless HMAC-SHA256 Bearer JWT + `HttpOnly; SameSite=Lax` cookies enforced via `require_auth()` in `backend/security.php`.
- **Single-Use Password Reset:** Forgot-password verification issues single-use cryptographic `reset_token` records (`password_resets`), preventing unauthenticated password updates.
- **IDOR & Injection Prevention:** Parameterized `mysqli` / `PDO` queries across all endpoints, strict owner-email scoping derived from verified tokens, bounded inputs, and CSPRNG alert IDs (`ALT-<16 hex>`).
- **SSRF & OS Command Protection:** `netshield_is_safe_public_target()` blocks private/loopback/link-local ranges on `ping` & `port_scan`; destructive `flush_arp` requires admin auth (`require_auth(true)`) + `NETSHIELD_ALLOW_OS_MUTATION=true`.
- **Secrets & Storage Hygiene:** Zero hardcoded credentials in source code; runtime secrets are loaded from `.env` (see `.env.example`), `.htaccess` blocks `.sqlite/.db/.sql/.env/.json/.lock` files, and fallback SQLite/log storage lives outside webroot under `storage/`.

---

## Local Setup (XAMPP / Web / Android)

### 1. Environment Configuration
Copy `.env.example` to `.env` in the repository root and fill in your credentials and secrets:

```ini
NETSHIELD_DB_HOST=localhost
NETSHIELD_DB_USER=netshield_app
NETSHIELD_DB_PASSWORD=your_db_password
NETSHIELD_DB_NAME=netshield_db

NETSHIELD_SMTP_HOST=smtp.gmail.com
NETSHIELD_SMTP_PORT=587
NETSHIELD_SMTP_USER=your_email@gmail.com
NETSHIELD_SMTP_PASS=your_app_password

NETSHIELD_API_KEY=your_strong_api_key
NETSHIELD_TOKEN_SECRET=your_random_64_char_hex_secret
NETSHIELD_ALLOWED_ORIGINS=http://localhost,http://127.0.0.1
```

### 2. Database & Backend (XAMPP)
1. Place the project in `htdocs/NetShield` (or configure Apache VirtualHost).
2. Import [`backend/netshield_db.sql`](backend/netshield_db.sql) into MySQL (or allow automatic SQLite fallback to `storage/netshield.sqlite`).
3. Verify the gateway at `http://localhost/NetShield/backend/index.php`.

### 3. Android App
Open the project root in **Android Studio** and sync Gradle (`Gradle 8.14.8`). Debug builds target your local backend URL (`buildTypes.debug`), while `release` builds enforce `https://` transport.

---

## Automated Testing & Verification Suites

### 1. Selenium Web E2E Tests (304 Cases)
```bash
cd selenium-tests
npm install
npm test
```
Outputs Excel report: `selenium-tests/reports/NetShield_Selenium_Test_Report.xlsx`

### 2. Appium Mobile E2E Tests (303 Cases)
```bash
cd appium-tests
npm install
npm test
```
Outputs Excel report: `appium-tests/reports/NetShield_Appium_Test_Report.xlsx`

### 3. Security Assessment (SAST + Live DAST + Excel)
```bash
cd "Vulnerability Test Results"
npm install
# Optional live non-destructive DAST against running XAMPP:
NETSHIELD_API_URL=http://localhost/NetShield/backend node dast-check.js
node generate-security-reports.js --fail-on-critical
```
Outputs: `findings.xlsx`, `endpoint-inventory.xlsx`, `security-review.md`, `executive-summary.md`, `dependency-report.md`

### 4. Baseline / Load Test (`100 VUs` / `60s`)
```bash
node load-tests/baseline-load-test.js
```
Outputs: `load-tests/Baseline_Load_Test_Report.xlsx` & `load-tests/baseline-load-results.json`

---

## GitHub Actions CI & Downloading All Excel Reports

The workflow [`.github/workflows/ci-all-tests.yml`](.github/workflows/ci-all-tests.yml) automatically runs all 4 test suites on every push, pull request, or manual `workflow_dispatch`:

1. Open the **Actions** tab on GitHub and select **NetShield - All 4 Test Suites & Excel Reports**.
2. Once the workflow finishes, scroll down to **Artifacts**.
3. Click **`NetShield-All-4-Test-Excel-Reports`** to download one ZIP archive containing every Excel report:
   - `NetShield_Selenium_Test_Report.xlsx`
   - `NetShield_Appium_Test_Report.xlsx`
   - `findings.xlsx`
   - `endpoint-inventory.xlsx`
   - `Baseline_Load_Test_Report.xlsx`
