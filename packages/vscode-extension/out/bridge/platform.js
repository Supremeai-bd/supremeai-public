"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createSecureStore = createSecureStore;
exports.detectPlatform = detectPlatform;
function createSecureStore() {
    const vscode = globalThis.acquireVsCodeApi?.();
    let reqSeq = 0;
    const pending = new Map();
    if (vscode && typeof window !== 'undefined') {
        window.addEventListener('message', (event) => {
            const m = event.data;
            if (m && m.type === 'secure_get_result' && typeof m.reqId === 'number') {
                const resolve = pending.get(m.reqId);
                if (resolve) {
                    pending.delete(m.reqId);
                    resolve(typeof m.value === 'string' ? m.value : null);
                }
            }
        });
    }
    return {
        async get(key) {
            if (!vscode || !key)
                return null;
            const reqId = ++reqSeq;
            return new Promise((resolve) => {
                pending.set(reqId, resolve);
                vscode.postMessage({ type: 'secure_get', key, reqId });
                setTimeout(() => {
                    if (pending.has(reqId)) {
                        pending.delete(reqId);
                        resolve(null);
                    }
                }, 5000);
            });
        },
        async set(key, value) {
            vscode?.postMessage({ type: 'secure_set', key, value });
        },
        async remove(key) {
            vscode?.postMessage({ type: 'secure_remove', key });
        },
    };
}
function detectPlatform() {
    return 'extension';
}
//# sourceMappingURL=platform.js.map