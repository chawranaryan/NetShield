/**
 * NetShield Web Application Configuration
 */

const NetShieldConfig = {
    // Determine API Base URL dynamically depending on server host or fallback to relative/local server
    getApiBaseUrl: function() {
        if (window.NETSHIELD_API_BASE_URL) {
            return window.NETSHIELD_API_BASE_URL;
        }
        const origin = window.location.origin;
        if (origin.includes('localhost') || origin.includes('127.0.0.1')) {
            return origin + '/NetShield/backend';
        }
        return './backend';
    },

    API_KEY: (typeof window !== 'undefined' && window.NETSHIELD_API_KEY) ? window.NETSHIELD_API_KEY : "",
    APP_NAME: "NetShield Enterprise Matrix",
    VERSION: "2.4.0-web",
    AUTO_REFRESH_INTERVAL_MS: 5000
};

if (typeof module !== 'undefined' && module.exports) {
    module.exports = NetShieldConfig;
}
