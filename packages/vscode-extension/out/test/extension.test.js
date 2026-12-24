"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
/**
 * Test Battery for unified packages/vscode-extension
 */
const assert = require("node:assert");
const fs = require("node:fs");
const http = require("node:http");
const path = require("node:path");
const mcp_bridge_1 = require("../mcp_bridge");
const models_1 = require("../models");
async function runTests() {
    console.log('=== SupremeAI VS Code Extension Tests ===');
    const pkgPath = path.resolve(__dirname, '../../package.json');
    assert.ok(fs.existsSync(pkgPath), 'package.json must exist');
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8'));
    assert.strictEqual(pkg.name, 'supremeai-vscode');
    assert.strictEqual(pkg.publisher, 'supremeai');
    assert.strictEqual(pkg.main, './out/extension.js');
    assert.strictEqual(pkg.contributes?.configuration?.properties?.['supremeai.towerUrl']?.default, mcp_bridge_1.DEFAULT_LIVE_MCP_TOWER_URL);
    const commandIds = pkg.contributes.commands.map((c) => c.command);
    assert.ok(commandIds.includes('supremeai.dispatchTask'));
    assert.ok(commandIds.includes('supremeai.viewRunway'));
    assert.ok(commandIds.includes('supremeai.emergencyStop'));
    assert.ok(commandIds.includes('supremeai.checkUpdates'));
    console.log('  ✓ package.json contributes all required commands & live MCP Tower URL');
    const bridge = new mcp_bridge_1.McpBridge('http://127.0.0.1:9999/mcp', 500);
    const health = await bridge.fetchHealth();
    assert.strictEqual(health.status, 'offline');
    assert.strictEqual(health.activeAgents, 0);
    const runway = await bridge.fetchRunway();
    assert.deepStrictEqual(runway, []);
    const invalidDispatch = await bridge.dispatchTask({
        repo: '',
        title: '',
        scopePaths: [],
        description: '',
    });
    assert.strictEqual(invalidDispatch.success, false);
    const invalidKill = await bridge.triggerEmergencyKill('12');
    assert.strictEqual(invalidKill, false);
    assert.strictEqual(models_1.MODEL_TIERS.length, 1);
    assert.strictEqual((0, models_1.tierToModel)('supreme-core'), 'auto');
    assert.strictEqual((0, models_1.tierToModel)('fast'), 'auto');
    assert.strictEqual((0, models_1.modelToTier)('auto'), 'supreme-core');
    const mockServer = http.createServer((req, res) => {
        let rawBody = '';
        req.on('data', (chunk) => {
            rawBody += chunk;
        });
        req.on('end', () => {
            assert.strictEqual(req.method, 'POST');
            assert.strictEqual(req.url, '/v1/chat/completions');
            assert.strictEqual(req.headers['x-supremeai-key'], 'test-key-123');
            const parsed = JSON.parse(rawBody);
            assert.strictEqual(parsed.model, 'auto');
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({
                choices: [{ message: { role: 'assistant', content: 'pong' } }],
            }));
        });
    });
    await new Promise((resolve) => mockServer.listen(0, '127.0.0.1', resolve));
    const port = mockServer.address().port;
    try {
        const res = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'X-SupremeAI-Key': 'test-key-123',
            },
            body: JSON.stringify({
                model: (0, models_1.tierToModel)('supreme-core'),
                messages: [{ role: 'user', content: 'ping' }],
                stream: false,
            }),
        });
        assert.strictEqual(res.status, 200);
        const data = (await res.json());
        assert.strictEqual(data.choices?.[0]?.message?.content, 'pong');
    }
    finally {
        mockServer.close();
    }
    console.log('ALL EXTENSION & UNIFIED VSIX TESTS PASSED!');
}
runTests().catch((err) => {
    console.error('Test failed:', err);
    process.exit(1);
});
//# sourceMappingURL=extension.test.js.map