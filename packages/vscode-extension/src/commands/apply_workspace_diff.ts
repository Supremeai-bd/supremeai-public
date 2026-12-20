/**
 * বাংলা মন্তব্য: ক্লিপবোর্ড বা AI রেসপন্স থেকে মাল্টি-ফাইল `WorkspaceEdit` প্রয়োগ এবং
 * অ্যাক্টিভ এডিটরের TypeScript/ESLint ডায়াগনস্টিকস অটো-ফিক্স কমান্ড।
 */
import * as vscode from 'vscode';
import { gatewayFetch } from '../gatewayAuth';
import { warnUserKeyRejected } from '../authNotice';
import { VsCodeSyncEngine } from '../sync_client';
import { extractMultiFilePatchesFromMarkdown } from '../workspace_diff_core';

const DEFAULT_GATEWAY_URL = 'https://supremeai-api-ulw0.onrender.com';

export async function applyMultiFileCodeBlocksCommand(): Promise<void> {
  const folder = vscode.workspace.workspaceFolders?.[0];
  if (!folder) {
    vscode.window.showWarningMessage('SupremeAI: Open a workspace folder before applying multi-file patches.');
    return;
  }

  const clipboardText = await vscode.env.clipboard.readText();
  const patches = extractMultiFilePatchesFromMarkdown(clipboardText);
  if (patches.length === 0) {
    vscode.window.showInformationMessage(
      'SupremeAI: Copy AI markdown containing ```lang file="src/..." code blocks first, then run Apply Multi-File Code Blocks.'
    );
    return;
  }

  const picked = await vscode.window.showQuickPick(
    patches.map((p) => ({
      label: p.relativePath,
      description: `${p.language} · ${p.content.split('\n').length} lines`,
      picked: true,
      patch: p,
    })),
    {
      canPickMany: true,
      title: `Apply ${patches.length} SupremeAI File Patch(es) to Workspace`,
      placeHolder: 'Select which workspace files to create or update',
    }
  );

  if (!picked || picked.length === 0) return;

  const edit = new vscode.WorkspaceEdit();
  for (const item of picked) {
    const targetUri = vscode.Uri.joinPath(folder.uri, item.patch.relativePath);
    edit.createFile(targetUri, { ignoreIfExists: true });
    try {
      const existingDoc = await vscode.workspace.openTextDocument(targetUri);
      const fullRange = new vscode.Range(
        new vscode.Position(0, 0),
        existingDoc.lineAt(Math.max(0, existingDoc.lineCount - 1)).range.end
      );
      edit.replace(targetUri, fullRange, item.patch.content);
    } catch {
      edit.insert(targetUri, new vscode.Position(0, 0), item.patch.content);
    }
  }

  const applied = await vscode.workspace.applyEdit(edit);
  if (applied) {
    vscode.window.showInformationMessage(
      `SupremeAI: Applied ${picked.length} file update(s) cleanly.`
    );
  } else {
    vscode.window.showErrorMessage('SupremeAI: WorkspaceEdit failed to apply.');
  }
}

export async function fixActiveDiagnosticsCommand(syncEngine?: VsCodeSyncEngine): Promise<void> {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    vscode.window.showInformationMessage('SupremeAI: Open a file with diagnostics first.');
    return;
  }

  const doc = editor.document;
  const diags = vscode.languages
    .getDiagnostics(doc.uri)
    .filter(
      (d) =>
        d.severity === vscode.DiagnosticSeverity.Error ||
        d.severity === vscode.DiagnosticSeverity.Warning
    )
    .slice(0, 8);

  if (diags.length === 0) {
    vscode.window.showInformationMessage('SupremeAI: No errors or warnings found in the active file.');
    return;
  }

  const config = vscode.workspace.getConfiguration('supremeai');
  const gatewayUrl = config.get<string>('gatewayUrl', DEFAULT_GATEWAY_URL);
  const apiKey = config.get<string>('apiKey', '') || process.env.SUPREMEAI_API_KEY || '';
  const synced = syncEngine?.getState();
  const model = synced?.autoModelRouting === false ? synced.selectedModelId : 'supreme-reason';

  const minLine = Math.max(0, Math.min(...diags.map((d) => d.range.start.line)) - 12);
  const maxLine = Math.min(doc.lineCount - 1, Math.max(...diags.map((d) => d.range.end.line)) + 12);
  const targetRange = new vscode.Range(
    new vscode.Position(minLine, 0),
    doc.lineAt(maxLine).range.end
  );
  const snippet = doc.getText(targetRange);
  const diagSummary = diags
    .map((d) => `- Line ${d.range.start.line + 1}: [${d.source || 'lint'}] ${d.message}`)
    .join('\n');

  await vscode.window.withProgress(
    {
      location: vscode.ProgressLocation.Notification,
      title: `SupremeAI: Fixing ${diags.length} diagnostic(s)...`,
      cancellable: false,
    },
    async () => {
      try {
        const res = await gatewayFetch(
          '/v1/chat/completions',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              model,
              messages: [
                {
                  role: 'system',
                  content:
                    'Fix the reported compiler/linter diagnostics in the provided code slice. Return ONLY a single fenced code block containing the exact replacement for the provided code slice.',
                },
                {
                  role: 'user',
                  content: `File: ${vscode.workspace.asRelativePath(doc.uri, false)} (lines ${
                    minLine + 1
                  }-${maxLine + 1})\n\nDiagnostics:\n${diagSummary}\n\nCode Slice:\n\`\`\`${
                    doc.languageId
                  }\n${snippet}\n\`\`\``,
                },
              ],
              temperature: 0.2,
              stream: false,
            }),
          },
          { gatewayUrl, apiKey, onUserKeyRejected: warnUserKeyRejected }
        );
        if (!res.ok) {
          vscode.window.showErrorMessage(`SupremeAI Fix failed (HTTP ${res.status}).`);
          return;
        }
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const content = data?.choices?.[0]?.message?.content || '';
        const blockMatch = content.match(/```[a-zA-Z0-9_-]*\r?\n([\s\S]*?)\r?\n?```/);
        if (!blockMatch) {
          vscode.window.showWarningMessage('SupremeAI did not return a replacement code block.');
          return;
        }
        const choice = await vscode.window.showInformationMessage(
          `Apply SupremeAI fix for ${diags.length} diagnostic(s)?`,
          'Apply Fix',
          'Cancel'
        );
        if (choice === 'Apply Fix') {
          await editor.edit((eb) => {
            eb.replace(targetRange, blockMatch[1]);
          });
        }
      } catch (err) {
        vscode.window.showErrorMessage(
          `SupremeAI Fix error: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
  );
}
