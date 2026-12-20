/**
 * বাংলা মন্তব্য: SupremeAI Spark (Cerebras/Groq Pool) চালিত Ghost-Text ইনলাইন অটোকমপ্লিট প্রোভাইডার।
 */
import * as vscode from 'vscode';
import { gatewayFetch } from './gatewayAuth';
import { warnUserKeyRejected } from './authNotice';
import { warnVsix } from './diagLog';
import {
  buildFimCompletionMessages,
  InlineCompletionLruCache,
  sanitizeInlineCompletionOutput,
  shouldTriggerInlineCompletion,
} from './inline_completion_core';

const DEFAULT_GATEWAY_URL = 'https://supremeai-api-ulw0.onrender.com';

export class SupremeAIInlineCompletionProvider implements vscode.InlineCompletionItemProvider {
  private readonly cache = new InlineCompletionLruCache(32);

  async provideInlineCompletionItems(
    document: vscode.TextDocument,
    position: vscode.Position,
    _context: vscode.InlineCompletionContext,
    token: vscode.CancellationToken
  ): Promise<vscode.InlineCompletionItem[] | null> {
    const config = vscode.workspace.getConfiguration('supremeai');
    if (!config.get<boolean>('enableInlineCompletions', true)) {
      return null;
    }

    const lineText = document.lineAt(position.line).text;
    const linePrefix = lineText.slice(0, position.character);
    const lineSuffix = lineText.slice(position.character);
    if (!shouldTriggerInlineCompletion(linePrefix)) {
      return null;
    }

    // Debounce 320ms so rapid keystrokes cancel before network dispatch
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, 320);
      token.onCancellationRequested(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    if (token.isCancellationRequested) return null;

    const startLine = Math.max(0, position.line - 45);
    const endLine = Math.min(document.lineCount - 1, position.line + 18);
    const prefix = document.getText(new vscode.Range(new vscode.Position(startLine, 0), position));
    const suffix = document.getText(
      new vscode.Range(position, new vscode.Position(endLine, document.lineAt(endLine).text.length))
    );
    const relativePath = vscode.workspace.asRelativePath(document.uri, false);

    const cacheKey = `${relativePath}::${prefix.slice(-240)}::<CURSOR>::${suffix.slice(0, 120)}`;
    const cached = this.cache.get(cacheKey);
    if (cached) {
      return [new vscode.InlineCompletionItem(cached, new vscode.Range(position, position))];
    }

    const gatewayUrl = config.get<string>('gatewayUrl', DEFAULT_GATEWAY_URL);
    const apiKey = config.get<string>('apiKey', '') || process.env.SUPREMEAI_API_KEY || '';
    if (!apiKey) {
      return null;
    }

    const controller = new AbortController();
    const cancelSub = token.onCancellationRequested(() => controller.abort());
    const timeout = setTimeout(() => controller.abort(), 3500);

    try {
      const res = await gatewayFetch(
        '/v1/chat/completions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            model: 'supreme-spark',
            messages: buildFimCompletionMessages({
              languageId: document.languageId,
              relativePath,
              prefix,
              suffix,
            }),
            temperature: 0.1,
            max_tokens: 192,
            stream: false,
          }),
        },
        { gatewayUrl, apiKey, onUserKeyRejected: warnUserKeyRejected }
      );
      if (!res.ok || token.isCancellationRequested) return null;

      const json = (await res.json().catch(() => null)) as {
        choices?: Array<{ message?: { content?: string } }>;
      } | null;
      const rawContent = json?.choices?.[0]?.message?.content || '';
      const cleanInsert = sanitizeInlineCompletionOutput(rawContent, lineSuffix);
      if (!cleanInsert) return null;

      this.cache.set(cacheKey, cleanInsert);
      return [new vscode.InlineCompletionItem(cleanInsert, new vscode.Range(position, position))];
    } catch (err: unknown) {
      if (!token.isCancellationRequested) {
        warnVsix('inline-completion', 'Inline completion request failed', err);
      }
      return null;
    } finally {
      clearTimeout(timeout);
      cancelSub.dispose();
    }
  }
}
