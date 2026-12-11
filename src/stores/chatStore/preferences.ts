import type { StoreApi } from 'zustand';
import type { ModelDetail, WorkbenchRunSettings } from '../../types';
import type { ChatState } from './types';
import { useCustomerStore } from '../useCustomerStore';
import { toast } from '../useToastStore';
import { safeStorage } from '../../utils/safeStorage';
import { RUN_SETTINGS_STORAGE_KEY } from './persistence';

type PreferenceActions = Pick<
  ChatState,
  'selectModel' | 'setCustomInstruction' | 'updateRunSettings' | 'setIsPromptModalOpen'
>;

// বাংলা মন্তব্য: original set/sync closure inject হয়; নতুন store বা preference-sync lane নয়।
export function createPreferenceActions(
  set: StoreApi<ChatState>['setState'],
  scheduleChatPrefsSync: () => void
): PreferenceActions {
  return {
    selectModel: (model: ModelDetail) => {
      set({ activeModel: model });
      const currentDefault = useCustomerStore.getState().userSettings.defaultModel;
      if (currentDefault !== model.id) {
        useCustomerStore.getState().updateSettings({ defaultModel: model.id });
      }
      scheduleChatPrefsSync();
      toast.info('Model Switched', `Active model set to ${model.name}`);
    },

    setCustomInstruction: (instruction: string) => {
      set({ customInstruction: instruction });
      scheduleChatPrefsSync();
    },
    updateRunSettings: (patch: Partial<WorkbenchRunSettings>) => {
      set((state) => {
        const next: WorkbenchRunSettings = { ...state.runSettings, ...patch };
        if (next.responseMimeType === 'application/json') {
          next.enableSearchGrounding = false;
        }
        try {
          safeStorage.setItem(RUN_SETTINGS_STORAGE_KEY, JSON.stringify(next));
        } catch {
          // বাংলা মন্তব্য: আগের মতো storage exception UI state/sync বন্ধ করে না।
        }
        return { runSettings: next };
      });
      scheduleChatPrefsSync();
    },
    setIsPromptModalOpen: (open: boolean) => set({ isPromptModalOpen: open }),
  };
}
