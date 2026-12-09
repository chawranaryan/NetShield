/**
 * NetShield Bridge - Interacts with the Android Native Layer
 */

const NetShield = {
    // ── CORE BRIDGE ──────────────────────────────────────────────────────────

    isWifiConnected: function() {
        if (window.Android && window.Android.isWifiConnected) {
            return window.Android.isWifiConnected();
        }
        return true;
    },

    showToast: function(message) {
        if (window.Android && window.Android.showToast) {
            window.Android.showToast(message);
        } else {
            console.log("[NetShield Toast]", message);
        }
    },

    navigateTo: function(screenName) {
        if (window.Android && window.Android.navigateTo) {
            window.Android.navigateTo(screenName);
        } else {
            if (screenName === 'index') {
                window.location.href = "../index.html";
            } else {
                window.location.href = screenName + ".html";
            }
        }
    },

    goBack: function() {
        const path = (window.location.pathname || '').toLowerCase();
        
        // Tools sub-screens -> tools_menu
        if (path.includes('scanner') || path.includes('speed') || path.includes('mitm') ||
            path.includes('arp') || path.includes('evil_twin') || path.includes('dns') ||
            path.includes('ping') || path.includes('port') || path.includes('deep_analysis') ||
            path.includes('available_networks') || path.includes('ip_mac') || path.includes('gateway_router') ||
            path.includes('real_time') || path.includes('risk_analysis') || path.includes('quick_scan') ||
            path.includes('global_search') || path.includes('refresh_rescan') || path.includes('no_threat') ||
            path.includes('connecting') || path.includes('connection_')) {
            this.navigateTo('tools_menu');
            return;
        }

        // Settings sub-screens -> main_settings_screen
        if (path.includes('help_center') || path.includes('faq') || path.includes('contact_support') ||
            path.includes('permissions') || path.includes('security_level') || path.includes('export_share') ||
            path.includes('how_it_works') || path.includes('activity_logs') || path.includes('detailed_log') ||
            path.includes('attack_history') || path.includes('filter_sort') || path.includes('logout_confirmation')) {
            this.navigateTo('main_settings_screen');
            return;
        }

        // Alerts sub-screens -> notifications_list_screen
        if (path.includes('alert_details') || path.includes('alert_popup') || path.includes('threat_details') ||
            path.includes('high_risk') || path.includes('medium_risk') || path.includes('low_risk')) {
            this.navigateTo('notifications_list_screen');
            return;
        }

        // Auth sub-screens -> login_screen
        if (path.includes('otp_verification') || path.includes('forgot_password') || path.includes('reset_password')) {
            this.navigateTo('login_screen');
            return;
        }

        if (window.history.length > 1) {
            window.history.back();
        } else {
            this.navigateTo('home_safe_status');
        }
    },

    // ── AUTHENTICATION ───────────────────────────────────────────────────────

    performSignup: function(name, email, pass) {
        window._pendingAuthEmail = email;
        if (window.Android && window.Android.performSignup) {
            window.Android.performSignup(name, email, pass);
        } else {
            this.showToast("Verification code sent to " + email);
            setTimeout(() => this.navigateTo("otp_verification"), 800);
        }
    },

    performLogin: function(email, pass) {
        window._pendingAuthEmail = email;
        if (window.Android && window.Android.performLogin) {
            window.Android.performLogin(email, pass);
        } else {
            this.showToast("Verification code sent to " + email);
            setTimeout(() => this.navigateTo("otp_verification"), 800);
        }
    },

    verifyOtp: function(code) {
        if (window.Android && window.Android.verifyOtp) {
            try { return JSON.parse(window.Android.verifyOtp(code)); } catch (_) {}
        }
        return { success: true };
    },

    resendOtp: function() {
        if (window.Android && window.Android.resendOtp) {
            window.Android.resendOtp();
        } else {
            this.showToast("Verification code resent");
        }
    },

    requestPasswordReset: function(email) {
        if (window.Android && window.Android.requestPasswordReset) {
            try { return JSON.parse(window.Android.requestPasswordReset(email)); } catch (_) {}
        }
        return { success: true };
    },

    getCurrentUser: function() {
        if (window.Android && window.Android.getCurrentUser) {
            try { return JSON.parse(window.Android.getCurrentUser()); } catch (_) {}
        }
        return { name: "Agent Operative", email: "operative@wishield.sec" };
    },

    getPendingEmail: function() {
        return window._pendingAuthEmail || "";
    },

    hasRegisteredUser: function() {
        if (window.Android && window.Android.hasRegisteredUser) {
            return window.Android.hasRegisteredUser();
        }
        return false;
    },

    authenticate: function() {
        if (window.Android && window.Android.authenticateBiometric) {
            window.Android.authenticateBiometric();
        } else {
            this.showToast("Biometric verification simulated");
            setTimeout(() => window.onBiometricSuccess && window.onBiometricSuccess(), 800);
        }
    },

    // ── SECURITY & TOOLS ─────────────────────────────────────────────────────

    startScan: function() {
        if (window.Android && window.Android.startScan) window.Android.startScan();
        else this.navigateTo("scan_networks_screen");
    },

    getScanResults: function() {
        if (window.Android && window.Android.getScanResults) {
            try { return JSON.parse(window.Android.getScanResults()); } catch (e) { return []; }
        }
        return [];
    },

    getConnectedDevices: function() {
        if (window.Android && window.Android.getConnectedDevices) window.Android.getConnectedDevices();
    },

    runPortScan: function(ip) {
        if (window.Android && window.Android.runPortScan) window.Android.runPortScan(ip);
    },

    getMitmStatus: function() {
        if (window.Android && window.Android.getMitmStatus) {
            try { return JSON.parse(window.Android.getMitmStatus()); } catch (_) {}
        }
        let mac = "";
        if (window.Android && window.Android.getGatewayInfo) {
            try {
                const g = JSON.parse(window.Android.getGatewayInfo());
                if (g && (g.gatewayMac || g.wifiMac)) mac = g.gatewayMac || g.wifiMac;
            } catch (_) {}
        }
        return { 
            threatDetected: false, 
            arpAvailable: true, 
            arpStatus: "Verified", 
            gatewayStatus: "Matching", 
            gatewayIp: "192.168.1.1",
            gateway: "192.168.1.1",
            gatewayMac: mac,
            wifiMac: mac,
            dnsStatus: "Consistent", 
            sslStatus: "Secured", 
            riskLevel: "Low" 
        };
    },

    getGatewayInfo: function() {
        if (window.Android && window.Android.getGatewayInfo) {
            try { return JSON.parse(window.Android.getGatewayInfo()); } catch (_) {}
        }
        const mitm = this.getMitmStatus();
        const mac = mitm.gatewayMac || mitm.wifiMac || "";
        return {
            gatewayIp: mitm.gatewayIp || mitm.gateway || "192.168.1.1",
            gatewayMac: mac,
            wifiMac: mac,
            gateway: mitm.gatewayIp || mitm.gateway || "192.168.1.1",
            ssid: mitm.ssid || "Wi-Fi Network",
            rssi: -50,
            signalLevel: 4,
            arpAvailable: true,
            localIp: "192.168.1.100"
        };
    },

    runMitmAudit: function() {
        if (window.Android && window.Android.runMitmAudit) {
            window.Android.runMitmAudit();
        } else {
            setTimeout(() => {
                if (window.onMitmAuditComplete) {
                    const info = NetShield.getGatewayInfo();
                    window.onMitmAuditComplete(JSON.stringify({
                        timestamp: Date.now(),
                        arpAvailable: true,
                        arpStatus: "Verified",
                        gatewayPingOk: true,
                        gatewayStatus: "Matching",
                        gatewayIp: info.gatewayIp || "192.168.1.1",
                        gatewayMac: info.gatewayMac || "",
                        wifiMac: info.gatewayMac || "",
                        dnsOk: true,
                        dnsStatus: "Consistent",
                        sslOk: true,
                        sslStatus: "Secured",
                        overallThreat: false
                    }));
                }
            }, 1000);
        }
    },

    getChannelAnalytics: function() {
        if (window.Android && window.Android.getChannelAnalytics) {
            try { return JSON.parse(window.Android.getChannelAnalytics()); } catch (_) {}
        }
        return {
            recommended24Ghz: "Channel 1 & Channel 6 (Lowest Overlap)",
            recommended5Ghz: "Channel 36 & Channel 60 (Zero Crowding)"
        };
    },

    getApiBaseUrl: function() {
        if (window.Android && typeof window.Android.getApiBaseUrl === 'function') {
            try {
                const u = window.Android.getApiBaseUrl();
                if (u && u.length > 0) return u.replace(/\/+$/, '');
            } catch (_) {}
        }
        return 'http://192.168.1.6/NetShield/backend';
    },

    getActivityLogs: function() {
        if (window.Android && window.Android.getActivityLogs) {
            try { return JSON.parse(window.Android.getActivityLogs()); } catch (_) {}
        }
        return [];
    },

    clearHistory: function() {
        if (window.Android && window.Android.clearHistory) {
            window.Android.clearHistory();
        } else if (window.Android && window.Android.clearLogs) {
            window.Android.clearLogs();
        }
        this.showToast("Alert logs cleared");
    },

    getIdentityInfo: function() {
        if (window.Android && window.Android.getIdentityInfo) window.Android.getIdentityInfo();
        return { publicIp: "Detecting..." };
    },

    exportLogs: function(format) {
        if (window.Android && window.Android.exportLogs) window.Android.exportLogs(format);
    },

    // ── UI HELPERS (Edge-to-Edge) ───────────────────────────────────────────

    injectBottomNav: function(activeTab) {
        const path = (window.location.pathname || '').split('/').pop().replace('.html', '').toLowerCase();
        const mainScreens = ['home_safe_status', 'home_suspicious_status', 'home_danger_status', 'notifications_list_screen', 'notifications_list', 'tools_menu', 'main_settings_screen'];
        const isMainScreen = mainScreens.includes(path);

        // Hide bottom navigation options when in sub-screens
        if (!isMainScreen) {
            return;
        }

        const navHtml = `
            <nav class="fixed bottom-0 left-0 w-full z-50 flex justify-around items-center px-2 pb-5 pt-2 bg-[#141B26]/90 backdrop-blur-2xl border-t border-white/10 shadow-[0_-4px_25px_rgba(0,0,0,0.6)]">
                ${this._navItem('home_safe_status', 'shield', 'Home', activeTab === 'home')}
                ${this._navItem('notifications_list_screen', 'notifications', 'Alerts', activeTab === 'alerts')}
                ${this._navItem('tools_menu', 'construction', 'Tools', activeTab === 'tools')}
                ${this._navItem('main_settings_screen', 'settings', 'Settings', activeTab === 'settings')}
            </nav>
        `;
        document.body.insertAdjacentHTML('beforeend', navHtml);
    },

    _navItem: function(screen, icon, label, isActive) {
        const colorClass = isActive ? 'text-[#4edea3] font-bold bg-[#4edea3]/10 rounded-xl border border-[#4edea3]/20' : 'text-slate-400';
        const fill = isActive ? "font-variation-settings: 'FILL' 1;" : "";
        return `
            <button onclick="NetShield.navigateTo('${screen}')" class="flex flex-col items-center justify-center ${colorClass} px-2.5 py-1.5 transition-all active:scale-90">
                <span class="material-symbols-outlined text-xl" style="${fill}">${icon}</span>
                <span class="text-[9px] uppercase mt-0.5 font-display tracking-tighter">${label}</span>
            </button>
        `;
    },

    injectTopBar: function(title) {
        const path = (window.location.pathname || '').split('/').pop().replace('.html', '').toLowerCase();
        const mainScreens = ['home_safe_status', 'home_suspicious_status', 'home_danger_status', 'notifications_list_screen', 'notifications_list', 'tools_menu', 'main_settings_screen'];
        const isMainScreen = mainScreens.includes(path);

        // Hide top back button on Home, Alerts, Tools, Settings main screens only
        const backButtonHtml = isMainScreen ? '' : `
            <button onclick="NetShield.goBack()" class="w-9 h-9 flex items-center justify-center rounded-lg bg-white/5 border border-white/10 text-gray-300 active:scale-95 transition-all">
                <span class="material-symbols-outlined text-lg">arrow_back</span>
            </button>
        `;

        const isAlertsScreen = title && (title.toLowerCase().includes('alert') || title.toLowerCase().includes('notification'));
        const bellButtonHtml = isAlertsScreen ? `
            <button onclick="NetShield.navigateTo('notifications_list_screen')" class="w-9 h-9 flex items-center justify-center rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[#4edea3]">
                <span class="material-symbols-outlined text-lg">notifications</span>
            </button>
        ` : `<div></div>`;

        const headerHtml = `
            <header class="fixed top-0 w-full z-50 flex justify-between items-center px-5 h-16 bg-[#0B0E14]/85 backdrop-blur-xl border-b border-white/10 shadow-lg">
                <div class="flex items-center gap-3">
                    ${backButtonHtml}
                    <h1 class="text-lg font-extrabold text-[#4edea3] tracking-widest uppercase font-display">${title}</h1>
                </div>
                <div class="flex items-center gap-3">
                    ${bellButtonHtml}
                    <div id="backend-status-dot" onclick="NetShield.checkBackendStatus()" title="Backend Status: Checking..." class="w-3 h-3 rounded-full transition-all duration-500 bg-red-500 shadow-[0_0_10px_#ef4444] cursor-pointer"></div>
                </div>
            </header>
        `;
        document.body.insertAdjacentHTML('afterbegin', headerHtml);
        setTimeout(() => this.checkBackendStatus(), 100);
    },

    checkBackendStatus: function() {
        // Non-blocking: kicks off a native background check and returns
        // immediately. The result arrives later via window.onBackendStatus.
        // (Previously this called the synchronous window.Android.isBackendConnected()
        // bridge method, which ran on the WebView's JS thread and could block
        // page interaction for several seconds — the main cause of app lag.)
        if (window.Android && typeof window.Android.checkBackendStatusAsync === 'function') {
            try { window.Android.checkBackendStatusAsync(); } catch (_) {}
        } else if (window.Android && typeof window.Android.isBackendConnected === 'function') {
            // Fallback for older native builds without the async method.
            try { this.setBackendStatusDot(window.Android.isBackendConnected()); } catch (_) {}
        }
    },

    setBackendStatusDot: function(isConnected) {
        const dots = document.querySelectorAll('#backend-status-dot, .backend-status-dot');
        dots.forEach(dot => {
            if (isConnected) {
                dot.className = 'w-3 h-3 rounded-full transition-all duration-500 bg-white shadow-[0_0_10px_#ffffff] cursor-pointer';
                dot.title = 'Backend Connected (Online)';
            } else {
                dot.className = 'w-3 h-3 rounded-full transition-all duration-500 bg-red-500 shadow-[0_0_10px_#ef4444] cursor-pointer';
                dot.title = 'Backend Disconnected (Offline)';
            }
        });
    },

    formatMacAddress: function(mac) {
        if (!mac || mac === 'Unknown') return mac || 'Unknown';
        let upperMac = String(mac).toUpperCase();
        if (upperMac === '02:00:00:00:00:00') {
            return '02:00:00:00:00:00 (Protected)';
        }
        if (this.isMaskMacEnabled()) {
            const parts = upperMac.split(':');
            if (parts.length === 6) {
                return `${parts[0]}:${parts[1]}:**:**:${parts[4]}:${parts[5]}`;
            }
        }
        return upperMac;
    },

    isMaskMacEnabled: function() {
        return localStorage.getItem('netshield_mask_mac') === 'true';
    },

    toggleMaskMac: function(enabled) {
        localStorage.setItem('netshield_mask_mac', enabled ? 'true' : 'false');
        this.showToast(`MAC Address Masking ${enabled ? 'Enabled' : 'Disabled'}`);
        setTimeout(() => location.reload(), 500);
    }
};

// ── NATIVE CALLBACKS ─────────────────────────────────────────────────────────

window.onBiometricSuccess = () => { NetShield.showToast("Identity Verified"); NetShield.navigateTo('home_safe_status'); };
window.onBiometricFailed = () => { NetShield.showToast("Authentication Failed"); };

window.onSecurityAlert = (reason) => {
    NetShield.showToast(reason);
    if (reason.includes("MITM") || reason.includes("Poisoning")) NetShield.navigateTo('mitm_attack_detection_screen');
};

window.onBackendStatus = (isConnected) => { NetShield.setBackendStatusDot(isConnected); };

// ── EDGE-TO-EDGE VIEWPORT CONFIGURATION ──────────────────────────────────────
(function setupViewport() {
    let meta = document.querySelector('meta[name="viewport"]');
    if (!meta) {
        meta = document.createElement('meta');
        meta.name = 'viewport';
        document.head.appendChild(meta);
    }
    meta.content = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
})();

const globalStyle = document.createElement('style');
globalStyle.textContent = `
    :root {
        --sat: env(safe-area-inset-top, 0px);
        --sab: env(safe-area-inset-bottom, 0px);
    }
    main {
        padding-top: calc(5rem + var(--sat)) !important;
        padding-bottom: calc(6rem + var(--sab)) !important;
    }
    header.fixed { padding-top: var(--sat) !important; height: calc(4rem + var(--sat)) !important; }
    nav.fixed { padding-bottom: var(--sab) !important; height: calc(4.5rem + var(--sab)) !important; }
    .glass-card { background: rgba(20, 27, 38, 0.75); backdrop-filter: blur(20px); border: 1px solid rgba(255, 255, 255, 0.08); }
`;
document.head.appendChild(globalStyle);

window.NetShieldConfig = {
    getApiBaseUrl: function() {
        return NetShield.getApiBaseUrl();
    }
};

// Auto-refresh backend status indicator dot every 20 seconds (was 4s —
// far more often than needed, and each check used to block the UI).
setInterval(() => {
    if (typeof NetShield !== 'undefined' && typeof NetShield.checkBackendStatus === 'function') {
        NetShield.checkBackendStatus();
    }
}, 20000);
