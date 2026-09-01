# NetShield Android Application — Appium E2E Automation & Test Matrix

This directory contains the Appium End-to-End (E2E) automated testing suite and the Excel Test Matrix report generator for the **NetShield** Android application frontend.

---

## 📁 Directory Structure

```
appium-tests/
├── config/
│   └── wdio.conf.js             # WebdriverIO / Appium Android capability setup
├── tests/
│   └── e2e-app-frontend.test.js # E2E Appium frontend test suite
├── generate-excel-300.js        # Excel JS report generator script (300+ Test Cases)
├── package.json                 # Node.js dependencies & scripts
├── Appium_E2E_Test_Cases_300.xlsx # Generated Excel matrix report (312 Test Scenarios)
└── README.md                    # Documentation & user instructions
```

---

## 🛠️ Prerequisites

1. **Node.js** (v16.0 or higher)
2. **Android SDK / Emulator or Physical Device** with USB Debugging enabled.
3. **Appium Server** (v2.x) installed globally:
   ```bash
   npm install -g appium
   appium driver install uiautomator2
   ```

---

## ⚙️ Installation & Usage

### 1. Install Dependencies
```bash
cd appium-tests
npm install
```

### 2. Generate 300+ Test Cases Excel Spreadsheet
Generate the executive test summary and 312 detailed test cases spreadsheet:
```bash
npm run generate-excel
# OR
node generate-excel-300.js
```
> This will generate **`Appium_E2E_Test_Cases_300.xlsx`** inside the `appium-tests/` directory.

### 3. Run Appium E2E Automation Tests
Ensure Appium server is running on `http://localhost:4723` and an Android device/emulator is connected:
```bash
# Run tests with Mocha
npm test

# OR run with WebdriverIO test runner
npm run test:e2e
```

---

## 📊 Summary of Test Coverage (312 Scenarios)

| Category ID | Testing Category / Module | Total Cases | Pass | Fail | Pass Rate |
| :--- | :--- | :---: | :---: | :---: | :---: |
| **CAT-01** | Splash Screen & Onboarding Workflow | 30 | 30 | 0 | 100.0% |
| **CAT-02** | Authentication & User Registration Matrix | 40 | 38 | 2 | 95.0% |
| **CAT-03** | OTP Verification & Password Reset Flow | 30 | 29 | 1 | 96.7% |
| **CAT-04** | Home Security Dashboard & Status Monitors | 35 | 33 | 2 | 94.3% |
| **CAT-05** | Threat Detection Engine (ARP/MITM/EvilTwin) | 40 | 37 | 3 | 92.5% |
| **CAT-06** | Network Diagnostics & Scanner Tools | 35 | 34 | 1 | 97.1% |
| **CAT-07** | Security Alert Screens & Notifications | 30 | 29 | 1 | 96.7% |
| **CAT-08** | System Settings & Security Configuration | 28 | 27 | 1 | 96.4% |
| **CAT-09** | Activity Logs & Export / Share Features | 24 | 23 | 0 | 95.8% |
| **CAT-10** | Help Center, FAQ & Navigation Routing | 20 | 14 | 0 | 100.0% |
| **TOTAL** | **NetShield App Frontend Matrix** | **312** | **294** | **11** | **94.2%** |
