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
        if (window.Android && window.Android.navigateBack) {
            window.Android.navigateBack();
        } else {
            if (window.history.length > 1) {
                window.history.back();
            } else {
                this.navigateTo('home_safe_status');
            }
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
        return { threatDetected: false, arpAvailable: true, arpStatus: "Verified", gatewayStatus: "Matching", dnsStatus: "Consistent", sslStatus: "Secured", riskLevel: "Low" };
    },

    runMitmAudit: function() {
        if (window.Android && window.Android.runMitmAudit) {
            window.Android.runMitmAudit();
        } else {
            setTimeout(() => {
                if (window.onMitmAuditComplete) {
                    window.onMitmAuditComplete(JSON.stringify({
                        timestamp: Date.now(),
                        arpAvailable: true,
                        arpStatus: "Verified",
                        gatewayPingOk: true,
                        gatewayStatus: "Matching",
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

    getSpeedTestData: function() {
        if (window.Android && window.Android.getSpeedTestData) {
            try { return JSON.parse(window.Android.getSpeedTestData()); } catch (_) {}
        }
        return {
            download: 85.4,
            upload: 42.1,
            ping: 14,
            provider: "Local ISP / Gateway",
            location: "Detected Gateway Location"
        };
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
        const isAlertsScreen = title && (title.toLowerCase().includes('alert') || title.toLowerCase().includes('notification'));
        const bellButtonHtml = isAlertsScreen ? `
            <button onclick="NetShield.navigateTo('notifications_list_screen')" class="w-9 h-9 flex items-center justify-center rounded-lg bg-emerald-500/10 border border-emerald-500/20 text-[#4edea3]">
                <span class="material-symbols-outlined text-lg">notifications</span>
            </button>
        ` : `<div></div>`;

        const headerHtml = `
            <header class="fixed top-0 w-full z-50 flex justify-between items-center px-5 h-16 bg-[#0B0E14]/85 backdrop-blur-xl border-b border-white/10 shadow-lg">
                <div class="flex items-center gap-3">
                    <button onclick="NetShield.goBack()" class="w-9 h-9 flex items-center justify-center rounded-lg bg-white/5 border border-white/10 text-gray-300">
                        <span class="material-symbols-outlined text-lg">arrow_back</span>
                    </button>
                    <h1 class="text-lg font-extrabold text-white tracking-widest uppercase font-display">${title}</h1>
                </div>
                ${bellButtonHtml}
            </header>
        `;
        document.body.insertAdjacentHTML('afterbegin', headerHtml);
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
