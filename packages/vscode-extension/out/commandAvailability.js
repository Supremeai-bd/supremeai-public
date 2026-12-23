"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.refreshCommandCache = refreshCommandCache;
exports.isCommandCached = isCommandCached;
exports.ensureCommandAvailable = ensureCommandAvailable;
exports._resetCommandCacheForTests = _resetCommandCacheForTests;
const vscode = require("vscode");
let cachedCommands = null;
async function refreshCommandCache() {
    const all = await vscode.commands.getCommands(true);
    cachedCommands = new Set(all);
    return cachedCommands;
}
function isCommandCached(id) {
    return cachedCommands?.has(id) ?? false;
}
async function ensureCommandAvailable(commandId, opts = {}) {
    if (!cachedCommands) {
        try {
            await refreshCommandCache();
        }
        catch {
            cachedCommands = null;
        }
    }
    if (cachedCommands?.has(commandId))
        return true;
    try {
        const fresh = await vscode.commands.getCommands(true);
        cachedCommands = new Set(fresh);
        if (cachedCommands.has(commandId))
            return true;
    }
    catch {
        /* fall through */
    }
    if (opts.notifyOnMissing !== false) {
        const source = opts.source ?? 'SupremeAI';
        vscode.window
            .showWarningMessage(`${source}: command "${commandId}" is not available yet. Reload the window to activate it.`, 'Reload Window')
            .then((choice) => {
            if (choice === 'Reload Window') {
                void vscode.commands.executeCommand('workbench.action.reloadWindow');
            }
        });
    }
    return false;
}
function _resetCommandCacheForTests() {
    cachedCommands = null;
}
//# sourceMappingURL=commandAvailability.js.map