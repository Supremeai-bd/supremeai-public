import { useBrowserTabController } from './tabKit/useBrowserTabController';
import { BrowserTabStrip } from './browser/BrowserTabStrip';
import { BrowserToolbar } from './browser/BrowserToolbar';
import { BrowserVaultDrawer } from './browser/BrowserVaultDrawer';
import { BrowserViewport } from './browser/BrowserViewport';

export {
  BROWSER_BOOKMARKS_STORAGE_KEY,
  classifyBrowserResponse,
  loadBrowserBookmarks,
  removeBrowserBookmark,
  saveBrowserBookmarks,
  upsertBrowserBookmark,
} from './tabKit/browserBookmarks';
export type { BrowserBookmark } from './tabKit/browserBookmarks';

export function WorkspaceBrowserTab() {
  const ctl = useBrowserTabController();
  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-slate-50 dark:bg-[#070a12]">
      <BrowserTabStrip ctl={ctl} />
      <BrowserToolbar ctl={ctl} />
      <BrowserVaultDrawer ctl={ctl} />
      <BrowserViewport ctl={ctl} />
    </div>
  );
}
