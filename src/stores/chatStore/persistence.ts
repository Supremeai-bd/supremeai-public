import type { ChatSession, WorkbenchRunSettings } from '../../types';
import { DEFAULT_WORKBENCH_RUN_SETTINGS } from '../../utils/workbenchUtils';
import { safeStorage } from '../../utils/safeStorage';
import {
  pruneSessionsForStorage,
  stripBulkyAudioAttachmentsForStorage,
} from '../../utils/imageAttachmentUtils';

export const STORAGE_KEY = 'supremeai_studio_sessions_v1';
export const RUN_SETTINGS_STORAGE_KEY = 'supremeai_workbench_run_settings_v1';

export function persistSessionsSafely(sessions: ChatSession[]): void {
  // বাংলা মন্তব্য: বেস৬৪ অডিও ব্লব localStorage-এর ৫MB কোটা পূর্ণ করা এড়াতে স্টোরেজে লেখার আগে ছাঁটা হয় (#438),
  // তবে ইন-মেমরি Zustand সেশনে প্লেব্যাকের জন্য অক্ষুণ্ণ থাকে।
  const compactSessions = stripBulkyAudioAttachmentsForStorage(sessions);
  if (!safeStorage.setItem(STORAGE_KEY, JSON.stringify(compactSessions))) {
    const pruned = pruneSessionsForStorage(compactSessions);
    safeStorage.setItem(STORAGE_KEY, JSON.stringify(pruned));
  }
}

export function loadSavedRunSettings(): WorkbenchRunSettings {
  try {
    const raw = safeStorage.getItem(RUN_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_WORKBENCH_RUN_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<WorkbenchRunSettings>;
    return {
      ...DEFAULT_WORKBENCH_RUN_SETTINGS,
      ...parsed,
    };
  } catch {
    return DEFAULT_WORKBENCH_RUN_SETTINGS;
  }
}
