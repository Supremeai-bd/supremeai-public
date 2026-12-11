import { LIVE_THEMES, type LiveThemeId } from '../../../data/themePresets';

// বাংলা মন্তব্য: theme registry-ই image SSOT; duplicate import বা loading আচরণ বদল নয়।
export function getBackdropAsset(themeId: LiveThemeId) {
  const theme = LIVE_THEMES.find((item) => item.id === themeId);
  return {
    photoSrc: theme?.previewImage,
    isNocturnalPhoto: Boolean(theme?.isNocturnalPhoto),
  };
}
