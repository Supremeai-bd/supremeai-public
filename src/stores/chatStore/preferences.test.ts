import { createStore } from 'zustand/vanilla';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useChatStore } from '../useChatStore';
import { useCustomerStore } from '../useCustomerStore';
import { toast } from '../useToastStore';
import { safeStorage } from '../../utils/safeStorage';
import * as preferenceSync from '../../services/userPreferencesSyncBus';
import { createPreferenceActions } from './preferences';
import { RUN_SETTINGS_STORAGE_KEY } from './persistence';
import type { ChatState } from './types';

const customerInitial = useCustomerStore.getState();
const makeStore = (sync = vi.fn()) =>
  createStore<ChatState>()((set) => ({
    ...useChatStore.getInitialState(),
    runSettings: { ...useChatStore.getInitialState().runSettings },
    ...createPreferenceActions(set, sync),
  }));

beforeEach(() => {
  safeStorage.removeItem(RUN_SETTINGS_STORAGE_KEY);
  vi.spyOn(toast, 'info').mockReturnValue('local-notice');
});
afterEach(() => {
  vi.restoreAllMocks();
  useCustomerStore.setState(customerInitial, true);
  useChatStore.setState(useChatStore.getInitialState(), true);
  safeStorage.removeItem(RUN_SETTINGS_STORAGE_KEY);
});

describe('typed preference action extraction', () => {
  it('updates instruction before syncing and keeps modal toggles local', () => {
    const sync = vi.fn();
    const store = makeStore(sync);
    sync.mockImplementation(() => expect(store.getState().customInstruction).toBe('concise'));
    store.getState().setCustomInstruction('concise');
    expect(sync).toHaveBeenCalledTimes(1);
    store.getState().setIsPromptModalOpen(true);
    expect(store.getState().isPromptModalOpen).toBe(true);
    store.getState().setIsPromptModalOpen(false);
    expect(store.getState().isPromptModalOpen).toBe(false);
    expect(sync).toHaveBeenCalledTimes(1);
  });
  it('merges run settings, disables grounding in JSON mode and writes before syncing', () => {
    const sync = vi.fn();
    const store = makeStore(sync);
    const before = store.getState().runSettings;
    sync.mockImplementation(() => {
      expect(JSON.parse(safeStorage.getItem(RUN_SETTINGS_STORAGE_KEY)!)).toEqual(
        store.getState().runSettings
      );
    });
    store
      .getState()
      .updateRunSettings({ responseMimeType: 'application/json', enableSearchGrounding: true });
    expect(store.getState().runSettings).toEqual({
      ...before,
      responseMimeType: 'application/json',
      enableSearchGrounding: false,
    });
    expect(before).not.toBe(store.getState().runSettings);
    expect(sync).toHaveBeenCalledTimes(1);
  });
  it('retains text-mode grounding and updates state/sync despite a storage exception', () => {
    const sync = vi.fn();
    const store = makeStore(sync);
    vi.spyOn(safeStorage, 'setItem').mockImplementation(() => {
      throw new Error('storage unavailable');
    });
    expect(() =>
      store
        .getState()
        .updateRunSettings({ responseMimeType: 'text/plain', enableSearchGrounding: true })
    ).not.toThrow();
    expect(store.getState().runSettings.enableSearchGrounding).toBe(true);
    expect(sync).toHaveBeenCalledTimes(1);
  });
  it('updates the customer default only when different while preserving sync and toast behavior', () => {
    const sync = vi.fn();
    const store = makeStore(sync);
    const model = store.getState().activeModel;
    useCustomerStore.setState({
      userSettings: { ...customerInitial.userSettings, defaultModel: model.id },
    });
    const update = vi
      .spyOn(useCustomerStore.getState(), 'updateSettings')
      .mockImplementation(() => {});
    store.getState().selectModel(model);
    expect(update).not.toHaveBeenCalled();
    const next = { ...model, id: 'local-other-model', name: 'Other local model' };
    store.getState().selectModel(next);
    expect(update).toHaveBeenCalledExactlyOnceWith({ defaultModel: next.id });
    expect(store.getState().activeModel).toBe(next);
    expect(sync).toHaveBeenCalledTimes(2);
    expect(toast.info).toHaveBeenLastCalledWith(
      'Model Switched',
      `Active model set to ${next.name}`
    );
  });
  it('keeps separately composed preference states isolated', () => {
    const a = makeStore();
    const b = makeStore();
    const before = b.getState().runSettings;
    a.getState().setCustomInstruction('only A');
    a.getState().updateRunSettings({ jsonSchemaText: 'only A' });
    expect(b.getState().customInstruction).not.toBe('only A');
    expect(b.getState().runSettings).toBe(before);
    expect(b.getState().runSettings.jsonSchemaText).not.toBe('only A');
  });
  it('wires the real public facade back to the existing preference sync callback', () => {
    const sync = vi.spyOn(preferenceSync, 'schedulePreferencesPatch').mockImplementation(() => {});
    useChatStore.getState().setCustomInstruction('facade instruction');
    expect(useChatStore.getState().customInstruction).toBe('facade instruction');
    expect(sync).toHaveBeenCalledWith(
      expect.objectContaining({
        chat_prefs: expect.objectContaining({ customInstruction: 'facade instruction' }),
      })
    );
  });
});
