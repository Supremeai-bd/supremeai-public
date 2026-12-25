import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import {
  buildMemoryItemsFromSharedText,
  detectSharedPayloadSource,
  extractMemoriesFromBrowserPage,
  extractMemoriesFromInboxMessage,
} from '../inboxMemoryExtractor';
import { ExternalShareBridgeModal } from '../../components/common/ExternalShareBridgeModal';
import { userMemoryService } from '../../services/userMemoryService';

const REPO_ROOT = resolve(__dirname, '../../..');

describe('Inbox + Browser Memory Extractor & Play-Protect-Safe Share Bridge', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('extracts contact, decision, task, and preference candidates in English and Bengali', () => {
    const candidates = extractMemoriesFromInboxMessage({
      channel: 'WhatsApp',
      sender: 'Tanvir Ahmed',
      subject: 'Q4 Launch Plan',
      body: [
        'We decided to launch the enterprise tier with $49 pricing.',
        'আগামী রবিবারের মধ্যে চূড়ান্ত প্রপোজাল পাঠাতে হবে।',
        'I prefer concise bullet updates on Telegram.',
      ].join('\n'),
      messageId: 'wa_101',
    });

    const kinds = candidates.map((c) => c.kind);
    expect(kinds).toContain('contact');
    expect(kinds).toContain('decision');
    expect(kinds).toContain('task');
    expect(kinds).toContain('preference');
    expect(candidates[0]?.sourceRef).toBe('WhatsApp:wa_101');
  });

  it('extracts deduplicated doc_chunk takeaways from Virtual Browser pages', () => {
    const firstPass = extractMemoriesFromBrowserPage({
      url: 'https://docs.example.com/rate-limits',
      title: 'API Rate Limits Guide',
      textPreview:
        'Enterprise accounts support up to 1200 requests per minute. Burst capacity is confirmed at 200 concurrent streams.',
    });

    expect(firstPass.length).toBeGreaterThan(0);
    expect(firstPass[0]?.kind).toBe('doc_chunk');
    expect(firstPass[0]?.content).toContain('API Rate Limits Guide');

    const secondPass = extractMemoriesFromBrowserPage({
      url: 'https://docs.example.com/rate-limits',
      title: 'API Rate Limits Guide',
      textPreview:
        'Enterprise accounts support up to 1200 requests per minute. Burst capacity is confirmed at 200 concurrent streams.',
      existingMemories: firstPass.map((m, idx) => ({
        id: `mem_${idx}`,
        content: m.content,
        kind: m.kind,
        source: 'browser',
        sourceRef: m.sourceRef,
        createdBy: 'user',
        status: 'confirmed',
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      })),
    });
    expect(secondPass).toHaveLength(0);
  });

  it('detects ChatGPT, Claude, Gemini, Perplexity, and mobile-share sources safely via URL hostnames', () => {
    expect(
      detectSharedPayloadSource({
        url: 'https://chatgpt.com/share/abc-123',
        text: '- Uses Rust and TypeScript',
      })
    ).toBe('chatgpt');
    expect(
      detectSharedPayloadSource({
        url: 'https://claude.ai/chat/xyz',
        text: 'Project architecture summary',
      })
    ).toBe('claude');
    expect(
      detectSharedPayloadSource({
        url: 'https://chatgpt.com.evil.example/phish',
        text: 'Plain message from friend',
      })
    ).toBe('mobile-share');
    expect(
      buildMemoryItemsFromSharedText({
        text: '- Lives in Dhaka\n- Building SupremeAI Studio',
      })
    ).toEqual(['Lives in Dhaka', 'Building SupremeAI Studio']);
  });

  it('declares Play-Protect-safe ACTION_SEND and ACTION_PROCESS_TEXT intents with zero dangerous permissions', () => {
    const manifest = readFileSync(
      resolve(REPO_ROOT, 'src-tauri/gen/android/app/src/main/AndroidManifest.xml'),
      'utf8'
    );
    expect(manifest).toContain('android.intent.action.SEND');
    expect(manifest).toContain('android.intent.action.PROCESS_TEXT');
    // বাংলা (OA-007, owner decision 2026-12-24): listener service এখন অনুমোদিত ব্যতিক্রম —
    // তবে SMS/Accessibility-এর মতো dangerous permission এখনো শূন্য।
    expect(manifest).toContain('android.permission.BIND_NOTIFICATION_LISTENER_SERVICE');
    expect(manifest).not.toContain('BIND_ACCESSIBILITY_SERVICE');
    expect(manifest).not.toContain('android.permission.RECEIVE_SMS');
    expect(manifest).not.toContain('android.permission.READ_SMS');

    const mainActivity = readFileSync(
      resolve(
        REPO_ROOT,
        'src-tauri/gen/android/app/src/main/java/com/supremeai/desktop/MainActivity.kt'
      ),
      'utf8'
    );
    expect(mainActivity).toContain('Intent.ACTION_SEND');
    expect(mainActivity).toContain('Intent.ACTION_PROCESS_TEXT');
    expect(mainActivity).toContain('supremeai-external-share');
  });

  it('renders ExternalShareBridgeModal on native share event and routes to AI Memory or Chat', async () => {
    const importSpy = vi
      .spyOn(userMemoryService, 'importItems')
      .mockResolvedValue({ added: 2, skipped: 0, memories: [] });
    const onSendToChat = vi.fn();
    const onSelectTab = vi.fn();

    render(
      <ExternalShareBridgeModal
        isGuest={false}
        onSendToChat={onSendToChat}
        onSelectTab={onSelectTab}
      />
    );

    window.dispatchEvent(
      new CustomEvent('supremeai-external-share', {
        detail: {
          title: 'ChatGPT Memory Export',
          text: '- Prefers Bengali + English technical explanations\n- Uses Tauri v2 for desktop and mobile',
          url: 'https://chatgpt.com/share/999',
        },
      })
    );

    expect(await screen.findByTestId('external-share-bridge-modal')).toBeTruthy();
    expect(screen.getByTestId('share-bridge-source-badge').textContent).toContain('ChatGPT');

    fireEvent.click(screen.getByTestId('share-bridge-save-memory'));
    await waitFor(() => {
      expect(importSpy).toHaveBeenCalledWith('chatgpt', [
        'Prefers Bengali + English technical explanations',
        'Uses Tauri v2 for desktop and mobile',
      ]);
      expect(onSelectTab).toHaveBeenCalledWith('ai-memory');
    });
  });
});
