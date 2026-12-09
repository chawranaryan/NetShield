import os

native_bridge_code = """
// ── NATIVE BRIDGE (WebMessage API) ───────────────────────────────────────
window.NativeBridge = {
    port: null,
    callbacks: {},
    messageId: 0,
    
    init: function() {
        window.addEventListener('message', (event) => {
            if (event.data === 'init_port' && event.ports && event.ports.length > 0) {
                this.port = event.ports[0];
                this.port.onmessage = (e) => this.handleMessage(e);
                console.log("NativeBridge initialized via WebMessagePort");
            }
        });
    },

    handleMessage: function(event) {
        try {
            const data = JSON.parse(event.data);
            if (data.id && this.callbacks[data.id]) {
                this.callbacks[data.id](data.response);
                delete this.callbacks[data.id];
            } else if (data.event === 'onWifiScanResults') {
                if (window.onWifiScanResults) window.onWifiScanResults(data.payload);
            }
        } catch(e) {
            console.error("NativeBridge parse error", e);
        }
    },

    send: function(action, payload = {}) {
        if (!this.port) return;
        this.port.postMessage(JSON.stringify({ action, ...payload }));
    },

    request: function(action, payload = {}) {
        return new Promise((resolve) => {
            if (!this.port) {
                resolve(null);
                return;
            }
            const id = ++this.messageId;
            this.callbacks[id] = resolve;
            this.port.postMessage(JSON.stringify({ id, action, ...payload }));
        });
    }
};
window.NativeBridge.init();

"""

def refactor_app_js(filepath):
    if not os.path.exists(filepath):
        return
        
    with open(filepath, 'r', encoding='utf-8') as f:
        content = f.read()

    if "window.NativeBridge =" not in content:
        # Inject at the very beginning after the comment block
        parts = content.split("const NetShieldApp = {", 1)
        if len(parts) == 2:
            content = parts[0] + native_bridge_code + "\nconst NetShieldApp = {" + parts[1]

    # Refactor fetchWifiScans
    content = content.replace(
        "if (window.Android) {",
        "if (window.NativeBridge && window.NativeBridge.port) {"
    ).replace(
        "if (typeof window.Android.getScanResults === 'function') {",
        "try {\n                    const rawResults = await window.NativeBridge.request('getScanResults');"
    ).replace(
        "const rawResults = window.Android.getScanResults();",
        ""
    ).replace(
        "if (typeof window.Android.startWifiScan === 'function') {\n                window.Android.startWifiScan();\n            }",
        "window.NativeBridge.send('startWifiScan');"
    )

    with open(filepath, 'w', encoding='utf-8') as f:
        f.write(content)

refactor_app_js(r'c:\Users\Windows\AndroidStudioProjects\NetShield\app\src\main\assets\app.js')
refactor_app_js(r'c:\Users\Windows\AndroidStudioProjects\NetShield\web_app\app.js')
print("app.js refactoring complete.")
