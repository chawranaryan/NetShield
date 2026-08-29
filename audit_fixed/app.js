/**
 * NetShield Bridge - Interacts with the Android Native Layer
 */

const NetShield = {
    // Show a native toast message
    showToast: function(message) {
        if (window.Android) {
            window.Android.showToast(message);
        } else {
            console.log("Toast:", message);
        }
    },

    // Navigate to a specific screen
    navigateTo: function(screenName) {
        if (window.Android) {
            window.Android.navigateTo(screenName);
        } else {
            // Browser fallback
            if (screenName === 'index') {
                window.location.href = "../index.html";
            } else {
                window.location.href = screenName + ".html";
            }
        }
    },

    // Go back to the previous screen
    goBack: function() {
        if (window.Android) {
            window.Android.navigateBack();
        } else {
            window.history.back();
        }
    },

    // Trigger Biometric Authentication
    authenticate: function() {
        if (window.Android) {
            window.Android.authenticateBiometric();
        } else {
            this.showToast("Biometric Auth not available in browser");
        }
    },

    // Trigger Network Scan
    startScan: function() {
        if (window.Android) {
            window.Android.startScan();
        } else {
            this.navigateTo("scan_networks_screen");
        }
    },

    // Get scanned devices
    getScanResults: function() {
        if (window.Android) {
            try {
                return JSON.parse(window.Android.getScanResults());
            } catch (e) {
                console.error("Error parsing scan results", e);
                return [];
            }
        }
        return [];
    },

    // UI Helper: Inject Bottom Navigation
    injectBottomNav: function(activeTab) {
        const navHtml = `
            <nav class="fixed bottom-0 left-0 w-full z-50 flex justify-around items-center px-2 pb-6 pt-3 bg-[#141B26]/90 backdrop-blur-2xl border-t border-white/10 shadow-[0_-4px_20px_rgba(0,0,0,0.5)]">
                ${this._navItem('home_safe_status', 'home', 'Home', activeTab === 'home')}
                ${this._navItem('available_networks_list', 'radar', 'Scan', activeTab === 'scan')}
                ${this._navItem('notifications_list_screen', 'notifications', 'Alerts', activeTab === 'alerts')}
                ${this._navItem('tools_menu', 'construction', 'Tools', activeTab === 'tools')}
                ${this._navItem('activity_logs_list', 'history', 'History', activeTab === 'history')}
                ${this._navItem('main_settings_screen', 'settings', 'Settings', activeTab === 'settings')}
            </nav>
        `;
        document.body.insertAdjacentHTML('beforeend', navHtml);
    },

    _navItem: function(screen, icon, label, isActive) {
        const colorClass = isActive ? 'text-emerald-400 font-bold bg-emerald-500/10 rounded-xl' : 'text-slate-500';
        const fill = isActive ? "font-variation-settings: 'FILL' 1;" : "";
        return `
            <button onclick="NetShield.navigateTo('${screen}')" class="flex flex-col items-center justify-center ${colorClass} px-2 py-1 transition-all active:scale-90">
                <span class="material-symbols-outlined" style="${fill}">${icon}</span>
                <span class="text-[9px] uppercase mt-0.5 font-display tracking-tighter">${label}</span>
            </button>
        `;
    },

    // UI Helper: Inject Top Bar
    injectTopBar: function(title) {
        const headerHtml = `
            <header class="fixed top-0 w-full z-50 flex justify-between items-center px-5 h-16 bg-[#0B0E14]/80 backdrop-blur-xl border-b border-white/10 transition-all">
                <div class="flex items-center gap-3">
                    <button onclick="NetShield.goBack()" class="p-1 hover:bg-white/5 rounded-full transition-colors active:scale-95">
                        <span class="material-symbols-outlined text-gray-400">arrow_back</span>
                    </button>
                    <h1 class="text-xl font-black text-white tracking-widest uppercase font-display">${title}</h1>
                </div>
                <button onclick="NetShield.navigateTo('notifications_list_screen')" class="w-10 h-10 flex items-center justify-center rounded-lg hover:bg-white/5 transition-colors text-emerald-500">
                    <span class="material-symbols-outlined">notifications</span>
                </button>
            </header>
        `;
        document.body.insertAdjacentHTML('afterbegin', headerHtml);
    }
};

// Global callback for Biometric Success (called from Kotlin)
window.onBiometricSuccess = function() {
    NetShield.showToast("Biometric Identity Verified");
    NetShield.navigateTo('home_safe_status');
};

// Global callback for Security Alerts (called from Kotlin)
window.onSecurityAlert = function(reason) {
    NetShield.showToast(reason);
    // Auto-navigate to threat screen if critical
    if (reason.includes("MITM") || reason.includes("Poisoning")) {
        NetShield.navigateTo('mitm_attack_detection_screen');
    }
};

// Apply common styles for transitions and clickables
const style = document.createElement('style');
style.textContent = `
    @keyframes fadeInSlide {
        from { opacity: 0; transform: translateY(10px); }
        to { opacity: 1; transform: translateY(0); }
    }
    main {
        animation: fadeInSlide 0.4s ease-out forwards;
    }
    .clickable {
        transition: all 0.2s ease;
        cursor: pointer;
    }
    .clickable:active {
        transform: scale(0.96);
        opacity: 0.8;
    }
    .glass-card {
        background: rgba(20, 27, 38, 0.7);
        backdrop-filter: blur(20px);
        border: 1px solid rgba(255, 255, 255, 0.08);
        cursor: pointer;
        transition: all 0.3s ease;
    }
    .glass-card:active {
        transform: scale(0.98);
    }
`;
document.head.appendChild(style);
