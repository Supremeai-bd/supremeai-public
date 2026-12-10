// বাংলা মন্তব্য: নষ্ট/অ-তালিকা saved prompts আর নীরবে গিলে ফেলা হয় না বা modal ক্র্যাশ করায় না —
// কিউরেটেড স্টার্টার টেমপ্লেটে ফেরে এবং logger.warn হয়।
import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_PROMPT_TEMPLATES } from '../../data/customerWorkspaceData';
import { logger } from '../../utils/logger';
import { CUSTOM_PROMPTS_KEY, loadSavedTemplates } from './PromptLibraryModal';

describe('loadSavedTemplates', () => {
  afterEach(() => {
    localStorage.removeItem(CUSTOM_PROMPTS_KEY);
    vi.restoreAllMocks();
  });

  it('returns the starter templates when nothing is saved, without warning', () => {
    const warn = vi.spyOn(logger, 'warn');
    expect(loadSavedTemplates()).toEqual(INITIAL_PROMPT_TEMPLATES);
    expect(warn).not.toHaveBeenCalled();
  });

  it("returns the user's saved list", () => {
    const mine = [{ ...INITIAL_PROMPT_TEMPLATES[0], id: 'custom_1', title: 'Mine' }];
    localStorage.setItem(CUSTOM_PROMPTS_KEY, JSON.stringify(mine));
    expect(loadSavedTemplates()).toEqual(mine);
  });

  it('corrupt JSON falls back and is logged instead of swallowed', () => {
    const warn = vi.spyOn(logger, 'warn');
    localStorage.setItem(CUSTOM_PROMPTS_KEY, '{not json');
    expect(loadSavedTemplates()).toEqual(INITIAL_PROMPT_TEMPLATES);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('a non-list value falls back instead of crashing the modal on .filter', () => {
    const warn = vi.spyOn(logger, 'warn');
    localStorage.setItem(CUSTOM_PROMPTS_KEY, '{"a":1}');
    expect(loadSavedTemplates()).toEqual(INITIAL_PROMPT_TEMPLATES);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  // বাংলা মন্তব্য: malformed item-এ title/description/tags সরাসরি পড়লে modal crash হতো।
  it.each([
    { label: 'missing fields', saved: [{}] },
    { label: 'null item', saved: [null] },
  ])('drops a list containing only $label and falls back', ({ saved }) => {
    const warn = vi.spyOn(logger, 'warn');
    localStorage.setItem(CUSTOM_PROMPTS_KEY, JSON.stringify(saved));

    expect(loadSavedTemplates()).toEqual(INITIAL_PROMPT_TEMPLATES);
    expect(warn).toHaveBeenCalledWith(
      'PromptLibraryModal: dropped malformed saved prompts; keeping valid entries',
      { dropped: 1, kept: 0 }
    );
  });

  it('keeps valid entries from a mixed list and warns about malformed ones', () => {
    const warn = vi.spyOn(logger, 'warn');
    const valid = { ...INITIAL_PROMPT_TEMPLATES[0], id: 'custom_2', title: 'Mine' };
    localStorage.setItem(
      CUSTOM_PROMPTS_KEY,
      JSON.stringify([null, valid, {}, { ...valid, tags: [null] }])
    );

    expect(loadSavedTemplates()).toEqual([valid]);
    expect(warn).toHaveBeenCalledWith(
      'PromptLibraryModal: dropped malformed saved prompts; keeping valid entries',
      { dropped: 3, kept: 1 }
    );
  });
});
