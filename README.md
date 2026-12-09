<div align="center">

# 🛡️ NetShield (WiShield)
### Zero-Trust Network Security, Threat Detection & Diagnostics Platform

[![Platform](https://img.shields.io/badge/Platform-Android%20(Kotlin)%20%7C%20Web%20%7C%20PHP%208.2-0F172A?style=for-the-badge&logo=android&logoColor=4EDEA3)](app)
[![Security Score](https://img.shields.io/badge/Security%20Score-100%20%2F%20100-065F46?style=for-the-badge&logo=shield&logoColor=white)](Vulnerability%20Test%20Results/executive-summary.md)
[![Selenium E2E](https://img.shields.io/badge/Selenium%20E2E-304%20%2F%20304%20Passed-16A34A?style=for-the-badge&logo=selenium&logoColor=white)](selenium-tests/tests/login-tests.js)
[![Appium E2E](https://img.shields.io/badge/Appium%20Mobile%20E2E-303%20%2F%20303%20Passed-16A34A?style=for-the-badge&logo=appium&logoColor=white)](appium-tests/app-tests.js)
[![Baseline Load Test](https://img.shields.io/badge/Load%20Test-630.67%20RPS%20%7C%20100%20VUs-0284C7?style=for-the-badge&logo=apachejmeter&logoColor=white)](load-tests/baseline-load-test.js)

**Defend local networks against ARP Spoofing, MITM Interception, Rogue Wi-Fi Access Points, and Port Vulnerabilities — across Mobile, Web, and Hardened REST APIs.**

[Features](#-core-security-features) • [Architecture](#%EF%B8%8F-system-architecture) • [Security Hardening](#-security-architecture-100--100) • [Quick Start](#-quick-start--setup) • [Test Benchmarks](#-verified-test--performance-benchmarks) • [CI Artifacts](#-github-actions--excel-reports)

</div>

---

## ✨ Why NetShield?

Modern mobile devices and laptops frequently connect to untrusted home, campus, and public Wi-Fi networks where attackers exploit ARP cache poisoning, DNS manipulation, rogue Evil-Twin APs, and SSL stripping.

**NetShield (WiShield)** delivers an integrated **Zero-Trust Network Perimeter** combining:
- 📱 **Native Android Application (Kotlin + WebView Bridge)** with real-time Wi-Fi telemetry, biometric authentication, and background security defense.
- 🌐 **Enterprise Web Security Console** for centralized live diagnostics, network maps, MITM/ARP monitoring, and account management.
- 🔐 **Hardened PHP 8.2 REST Backend** protected with HMAC-SHA256 JWT tokens, OTP-verified identity workflows, parameterized SQL queries, SSRF controls, and non-webroot storage isolation.

---

## 🛡️ Core Security Features

### 1. Zero-Trust Identity & OTP Authentication
| Capability | Implementation Details |
| --- | --- |
| **Pending Signup Verification** | Accounts remain unactivated in `pending_users` until 6-digit email OTP verification; auto-expires after 30 minutes |
| **Email Hygiene** | Normalized lowercase/trimmed emails, `.com` format validation, DNS MX verification, typo hints, and disposable-domain blocking |
| **Brute-Force Defense** | CSPRNG 6-digit hashed OTPs (`password_verify()`), 5-minute TTL, max **5 wrong attempts** lock, and **120-second** backend/frontend resend cooldown |
| **Tokenized Recovery** | Single-use cryptographic `reset_token` (`password_resets`) required before updating passwords |
| **Mobile Biometrics** | Integrated Android biometric authentication callback alongside OTP-gated login |

### 2. Real-Time Cyber Threat Detection
- **⚔️ Man-in-the-Middle (MITM) 4-Vector Inspector:** Audits Gateway ARP table consistency, Gateway link health, DNS resolution integrity, and strict TLS certificate validation (`verify_peer => true`).
- **🕵️ ARP Spoofing Guard:** Inspects subnet IP-to-MAC hardware tables, flags duplicate MAC conflicts (`CONFLICT / POISONED`), logs inspection history, and supports admin-only remediation guards.
- **🚨 Real-Time Security Pulse & Alerts:** Automatically switches dashboard posture between `Safe` and `High Risk Danger` states when threats are active, with per-user tenant-isolated alert histories.

### 3. Network Discovery & Diagnostics Arsenal
- **📶 Wi-Fi Spectrum Scanner:** Scans nearby SSIDs & vendor OUIs with `All Bands`, `2.4 GHz`, `5 GHz`, `Connected Only`, Sort/Filter modals, and optimal channel recommendations.
- **🖥️ Connected Device Scanner:** Enumerates active gateway routers, host adapters, and LAN subnet devices with vendor identification.
- **🔍 Port Vulnerability Auditor & DNS Lookup:** Audits target ports (`HTTP`, `HTTPS`, open/closed state) with server-side SSRF protections, plus live DNS `A` and `AAAA` record resolution.
- **🔒 Privacy Controls:** Built-in **MAC Address Masking** toggle across UI telemetry cards (`60:98:**:**:B2:81`).

---

## 🏗️ System Architecture

```mermaid
flowchart LR
    subgraph Clients["Client Applications"]
        AND["📱 Android App<br/>(Kotlin + WebView Bridge)"]
        WEB["🌐 Web Security Console<br/>(web_app/app.js + HTML5)"]
    end

    subgraph SecurityLayer["API Security & Middleware"]
        HT[".htaccess Deny Rules<br/>& HTTP Security Headers"]
        SEC["🔐 backend/security.php<br/>JWT · HttpOnly Cookies · CORS<br/>X-API-KEY · SSRF Guard · Rate Limit"]
    end

    subgraph Backend["Hardened PHP 8.2 Microservices"]
        AUTH["auth_api.php / mailer.php<br/>Signup · Login · OTP · Profile"]
        TOOLS["tools_api.php & wifi_api.php<br/>Ping · Ports · DNS · MITM · ARP · Wi-Fi"]
        LOGS["alerts_api.php · upload_log.php · get_logs.php<br/>Owner-Scoped Alerts & Telemetry"]
    end

    subgraph Storage["Isolated Data Layer (Outside Webroot)"]
        DB[("MySQL (mysqli)<br/>Prepared Statements")]
        SQLITE[("storage/netshield.sqlite<br/>& security_threats.json")]
        ENV[".env Secrets<br/>SMTP · DB · Signing Keys"]
    end

    AND & WEB -->|"HTTPS + Bearer JWT + X-API-KEY"| HT --> SEC
    SEC --> AUTH & TOOLS & LOGS
    AUTH & TOOLS & LOGS --> DB
    AUTH & TOOLS & LOGS -.->|"Zero-Downtime Fallback"| SQLITE
    SEC -.-> ENV
```

---

## 🔐 Security Architecture (`100 / 100`)

All **20 identified security risks** (6 Critical, 6 High, 5 Medium, 3 Low) plus duplicate-backend parity have been remediated and verified clean across both [`backend/`](backend) and [`web_app/backend/`](web_app/backend):

- **Stateless Signed Sessions:** HMAC-SHA256 Bearer JWT + `HttpOnly; SameSite=Lax` cookies enforced via shared `require_auth()`.
- **Strict Tenant / Owner Isolation:** `get_profile`, `update_profile`, `alerts_api.php`, `get_logs.php`, and `wifi_api.php` derive identity strictly from verified tokens — eliminating cross-tenant IDOR.
- **SQL Injection & Input Bounds:** All MySQL (`mysqli`) and SQLite (`PDO`) queries use prepared statements with bounded payload lengths and CSPRNG alert IDs (`ALT-<16 hex>`).
- **SSRF & Host Safety:** `netshield_is_safe_public_target()` blocks loopback (`127.0.0.0/8`), link-local (`169.254.0.0/16`), and private RFC1918 probing on `ping`/`port_scan`; host ARP mutation requires `require_auth(true)` + opt-in env flag.
- **Secrets & Webroot Isolation:** Zero hardcoded credentials in code; `.htaccess` returns `HTTP 403` for `.sqlite`, `.sql`, `.env`, `.json`, `.lock`, and `composer.json`, while SQLite and logs reside outside webroot in `storage/`.

---

## 📁 Repository Structure

```text
NetShield/
├── app/                         # Native Android Kotlin app + WebView UI screens & JS bridge
├── web_app/                     # Enterprise Web Console + synchronized backend mirror
├── backend/                     # Hardened PHP 8.2 REST/JSON endpoints, security.php & SQL schema
├── selenium-tests/              # 304 automated Web E2E tests (Selenium WebDriver + ExcelJS)
├── appium-tests/                # 303 automated Mobile E2E tests (WebView Emulation + ExcelJS)
├── load-tests/                  # 100-VU / 60-sec live Baseline Load Test runner + Excel report
├── Vulnerability Test Results/  # SAST/DAST audit engine, findings.xlsx & endpoint-inventory.xlsx
├── .github/workflows/           # Automated CI pipelines (All 4 Test Suites + Security Review)
├── .env.example                 # Template for runtime DB, SMTP, API key & JWT signing secrets
└── storage/                     # Non-webroot runtime SQLite & threat logs (git-ignored)
```

---

## 🚀 Quick Start & Setup

<details>
<summary><b>1. Configure Environment Variables (<code>.env</code>)</b></summary>

Copy [`.env.example`](.env.example) to `.env` in the repository root and configure your own secrets:

```ini
NETSHIELD_DB_HOST=localhost
NETSHIELD_DB_USER=netshield_app
NETSHIELD_DB_PASSWORD=your_strong_db_password
NETSHIELD_DB_NAME=netshield_db

NETSHIELD_SMTP_HOST=smtp.gmail.com
NETSHIELD_SMTP_PORT=587
NETSHIELD_SMTP_USER=your_email@gmail.com
NETSHIELD_SMTP_PASS=your_rotated_app_password

NETSHIELD_API_KEY=your_strong_api_key
NETSHIELD_TOKEN_SECRET=your_random_64_char_hex_secret
NETSHIELD_ALLOWED_ORIGINS=http://localhost,http://127.0.0.1
```

</details>

<details>
<summary><b>2. Start PHP / MySQL Backend (XAMPP)</b></summary>

1. Place the repository inside XAMPP `htdocs/NetShield` (or configure an Apache VirtualHost).
2. Import [`backend/netshield_db.sql`](backend/netshield_db.sql) into MySQL (or rely on automatic SQLite fallback at `storage/netshield.sqlite`).
3. Verify gateway health: `http://localhost/NetShield/backend/index.php`

</details>

<details>
<summary><b>3. Build & Run Android App</b></summary>

1. Open the root directory in **Android Studio** and sync Gradle (**Gradle 8.14.8**).
2. Debug builds point to your configured LAN dev URL in [`app/build.gradle.kts`](app/build.gradle.kts), while **Release builds enforce HTTPS-only transport**.

</details>

---

## 📊 Verified Test & Performance Benchmarks

| Assessment / Test Suite | Scope & Configuration | Observed Result | Output Artifact |
| --- | --- | --- | --- |
| **1. Selenium Web E2E** | Web UI auth, signup, OTP, cooldown & security flows | **304 / 304 Passed** (`0` Failed) | `NetShield_Selenium_Test_Report.xlsx` |
| **2. Appium Mobile E2E** | Android WebView bridge, OTP, biometrics, MITM, ARP & Spectrum | **303 / 303 Passed** (`0` Failed) | `NetShield_Appium_Test_Report.xlsx` |
| **3. Security SAST + DAST** | PHP 8.2 syntax (30 scripts) + 21 controls + 17 live XAMPP DAST probes | **100 / 100 Score** (`0` Critical/High/Med/Low) | `findings.xlsx`, `endpoint-inventory.xlsx` |
| **4. Baseline Load Test** | Live XAMPP API (`100` concurrent VUs × `60s` continuous) | **630.67 RPS** · **37,852 reqs** · **100% OK** · Avg **158.20 ms** (Min `3.81 ms` / Max `958.54 ms`) | `Baseline_Load_Test_Report.xlsx` |

<details>
<summary><b>Commands to Run Every Suite Locally</b></summary>

```bash
# 1. Selenium Web E2E Suite
cd selenium-tests && npm install && npm test

# 2. Appium Mobile E2E Suite
cd appium-tests && npm install && npm test

# 3. Security Audit + Live XAMPP DAST
cd "Vulnerability Test Results" && npm install
NETSHIELD_API_URL=http://localhost/NetShield/backend node dast-check.js
node generate-security-reports.js --fail-on-critical

# 4. Baseline Load Test (100 VUs / 60s)
node load-tests/baseline-load-test.js
```

</details>

---

## 📦 GitHub Actions & Excel Reports

Every push and pull request triggers [`.github/workflows/ci-all-tests.yml`](.github/workflows/ci-all-tests.yml), executing all 4 test suites in parallel and bundling every Excel workbook for one-click download:

1. Open the **Actions** tab in GitHub and select **NetShield - All 4 Test Suites & Excel Reports**.
2. Click the latest workflow run and scroll to **Artifacts**.
3. Download **`NetShield-All-4-Test-Excel-Reports`** to receive one ZIP archive containing:
   - `NetShield_Selenium_Test_Report.xlsx`
   - `NetShield_Appium_Test_Report.xlsx`
   - `findings.xlsx`
   - `endpoint-inventory.xlsx`
   - `Baseline_Load_Test_Report.xlsx`
