"use strict";
/**
 * MCP Control Tower Client Bridge
 * Communicates via HTTPS/JSON-RPC to the live SupremeAI Control Tower endpoint.
 */
Object.defineProperty(exports, "__esModule", { value: true });
exports.McpBridge = exports.DEFAULT_LIVE_MCP_TOWER_URL = void 0;
exports.DEFAULT_LIVE_MCP_TOWER_URL = 'https://supremeai-mcp-tower-live.onrender.com/mcp';
class McpBridge {
    towerUrl;
    timeoutMs;
    constructor(towerUrl = exports.DEFAULT_LIVE_MCP_TOWER_URL, timeoutMs = 8000) {
        this.towerUrl = towerUrl;
        this.timeoutMs = timeoutMs;
    }
    updateConfig(towerUrl, timeoutMs = 8000) {
        this.towerUrl = towerUrl;
        this.timeoutMs = timeoutMs;
    }
    async fetchHealth() {
        const started = Date.now();
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const healthUrl = this.towerUrl
                .replace(/\/agents\/[^/]+\/mcp\/?$/i, '/health')
                .replace(/\/mcp\/?$/i, '/health');
            const res = await fetch(healthUrl, {
                method: 'GET',
                headers: { Accept: 'application/json' },
                signal: controller.signal,
            });
            const latencyMs = Date.now() - started;
            if (!res.ok) {
                return {
                    status: 'degraded',
                    activeAgents: 0,
                    openClaims: 0,
                    runwayDepth: 0,
                    latencyMs,
                    lastChecked: new Date().toISOString(),
                };
            }
            const data = (await res.json().catch(() => ({})));
            return {
                status: data.status || 'nominal',
                activeAgents: typeof data.activeAgents === 'number' ? data.activeAgents : 0,
                openClaims: typeof data.openClaims === 'number' ? data.openClaims : 0,
                runwayDepth: typeof data.runwayDepth === 'number' ? data.runwayDepth : 0,
                latencyMs,
                lastChecked: new Date().toISOString(),
            };
        }
        catch {
            return {
                status: 'offline',
                activeAgents: 0,
                openClaims: 0,
                runwayDepth: 0,
                latencyMs: Date.now() - started,
                lastChecked: new Date().toISOString(),
            };
        }
        finally {
            clearTimeout(timer);
        }
    }
    async fetchRunway() {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const payload = {
                jsonrpc: '2.0',
                id: Date.now(),
                method: 'tools/call',
                params: {
                    name: 'work_runway_status',
                    arguments: {},
                },
            };
            const res = await fetch(this.towerUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal,
            });
            if (!res.ok)
                return [];
            const data = (await res.json().catch(() => ({})));
            const rawText = data?.result?.content?.[0]?.text;
            if (!rawText)
                return [];
            const parsed = JSON.parse(rawText);
            return Array.isArray(parsed) ? parsed : [];
        }
        catch {
            return [];
        }
        finally {
            clearTimeout(timer);
        }
    }
    async dispatchTask(req) {
        if (!req.title || !req.repo) {
            return { success: false, error: 'Task title and repository are required.' };
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const bodyLines = [
                req.description || '',
                '',
                `**Scope paths:** ${req.scopePaths.length ? req.scopePaths.join(', ') : '(none)'}`,
                `**Priority:** ${req.priority || 'P1-high'}`,
            ];
            const payload = {
                jsonrpc: '2.0',
                id: Date.now(),
                method: 'tools/call',
                params: {
                    name: 'github.create_issue',
                    arguments: {
                        title: req.title,
                        body: bodyLines.join('\n'),
                        repo: req.repo,
                        labels: [req.priority || 'P1-high', 'status:unclaimed'],
                    },
                },
            };
            const res = await fetch(this.towerUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal,
            });
            if (!res.ok) {
                return { success: false, error: `Tower responded with HTTP ${res.status}` };
            }
            const data = (await res.json().catch(() => ({})));
            if (data.error) {
                return { success: false, error: data.error.message || 'MCP Dispatch Error' };
            }
            if (!data.result) {
                return { success: false, error: 'MCP response missing result' };
            }
            const responseText = data.result.content?.[0]?.text || '';
            if (data.result.isError) {
                return { success: false, error: responseText || 'MCP tool reported an error' };
            }
            let taskId;
            let issueNumber;
            if (responseText) {
                try {
                    const parsed = JSON.parse(responseText);
                    taskId =
                        parsed.taskId ||
                            parsed.task_id ||
                            parsed.id ||
                            undefined;
                    const rawIssue = parsed.issueNumber ?? parsed.issue_number ?? parsed.issue;
                    if (typeof rawIssue === 'number')
                        issueNumber = rawIssue;
                    else if (typeof rawIssue === 'string' && /^\d+$/.test(rawIssue)) {
                        issueNumber = Number(rawIssue);
                    }
                }
                catch {
                    taskId = responseText;
                }
            }
            if (!responseText && !taskId) {
                return { success: false, error: 'MCP dispatch returned no result content' };
            }
            return {
                success: true,
                taskId,
                issueNumber,
            };
        }
        catch (err) {
            return {
                success: false,
                error: err instanceof Error ? err.message : 'Network error during dispatch',
            };
        }
        finally {
            clearTimeout(timer);
        }
    }
    async triggerEmergencyKill(pin) {
        if (!pin || pin.length < 4) {
            return false;
        }
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), this.timeoutMs);
        try {
            const payload = {
                jsonrpc: '2.0',
                id: Date.now(),
                method: 'tools/call',
                params: {
                    name: 'emergency_kill_switch',
                    arguments: { pin },
                },
            };
            const res = await fetch(this.towerUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(payload),
                signal: controller.signal,
            });
            if (!res.ok)
                return false;
            const data = (await res.json().catch(() => ({})));
            if (data.error)
                return false;
            if (!data.result || data.result.isError)
                return false;
            return true;
        }
        catch {
            return false;
        }
        finally {
            clearTimeout(timer);
        }
    }
}
exports.McpBridge = McpBridge;
//# sourceMappingURL=mcp_bridge.js.map