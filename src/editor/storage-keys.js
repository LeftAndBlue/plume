/**
 * localStorage 键的唯一来源。
 * 偏好类键参与设置备份（SETTINGS_KEYS）；草稿与会话是运行状态，不参与。
 */

export const DRAFT_KEY = "plume.recovery.v1";
export const DRAFT_LIST_KEY = "plume.recovery.list.v1";
export const DRAFT_INDEX_KEY = "plume.recovery.index.v2";
export const DRAFT_BODY_PREFIX = "plume.recovery.body.v2.";
export const WORD_GOAL_KEY = "plume.wordGoals.v1";
export const SIDE_KEY = "plume.side";
export const SIDE_OPEN_KEY = "plume.sidebar";
export const SIDEBAR_WIDTH_KEY = "plume.sidebarWidth";
export const SPLIT_RATIO_KEY = "plume.splitRatio";
/** 是否显示文档标签栏（标签栏左端按钮可收起，状态栏 / 视图菜单可恢复） */
export const TABS_VISIBLE_KEY = "plume.tabsVisible";
/** 是否显示编辑器顶部右侧悬浮快捷工具栏 */
export const QUICK_BAR_VISIBLE_KEY = "plume.quickBarVisible";
export const IMAGE_FOLDER_KEY = "plume.imageFolder.v1";
export const IMAGE_UPLOAD_MODE_KEY = "plume.imageUploadMode.v1";
export const IMAGE_UPLOAD_PROVIDER_KEY = "plume.imageUploadProvider.v1";
export const PICGO_URL_KEY = "plume.picgoUrl.v1";
export const EASYIMAGE_URL_KEY = "plume.easyimageUrl.v1";
export const EASYIMAGE_TOKEN_KEY = "plume.easyimageToken.v1";
export const RECENT_KEY = "plume.recent";
export const SESSION_KEY = "plume.session.v1";
export const LOCALE_KEY = "plume.locale";
export const CUSTOM_THEMES_KEY = "plume.customThemes.v1";
export const THEME_REGISTRY_URL_KEY = "plume.themeRegistryUrl.v1";
export const THEME_REGISTRY_CACHE_KEY = "plume.themeRegistryCache.v1";
export const THEME_SUBMIT_AUTHOR_KEY = "mdstudio.theme.submitAuthor";
export const PANDOC_PATH_KEY = "plume.pandocPath.v1";
export const EXPORT_PRESETS_KEY = "plume.exportPresets.v1";
export const TASK_SCOPE_KEY = "plume.taskScope.v1";
export const TASK_STATUS_KEY = "plume.taskStatus.v1";
export const TASK_HIDE_DONE_KEY = "plume.taskHideDone.v1";
/** 安全开关：导出脚本钩子默认关闭，且故意不纳入 SETTINGS_KEYS，防止导入设置自动启用命令执行。 */
export const EXPORT_HOOKS_ENABLED_KEY = "plume.exportHooksEnabled.v1";

/** theme.js 的外观偏好（含主题）。theme.js 内部另有同名常量，改动时两处同步。 */
export const APPEARANCE_KEY = "markline.appearance.v1";

/** 设置备份覆盖的键（白名单，导入时也只认这些）。 */
export const SETTINGS_KEYS = [
  APPEARANCE_KEY,
  IMAGE_FOLDER_KEY,
  IMAGE_UPLOAD_MODE_KEY,
  IMAGE_UPLOAD_PROVIDER_KEY,
  PICGO_URL_KEY,
  EASYIMAGE_URL_KEY,
  SIDE_KEY,
  SIDE_OPEN_KEY,
  SIDEBAR_WIDTH_KEY,
  SPLIT_RATIO_KEY,
  TABS_VISIBLE_KEY,
  QUICK_BAR_VISIBLE_KEY,
  RECENT_KEY,
  LOCALE_KEY,
  WORD_GOAL_KEY,
  CUSTOM_THEMES_KEY,
  THEME_REGISTRY_URL_KEY,
  PANDOC_PATH_KEY,
  EXPORT_PRESETS_KEY,
  TASK_SCOPE_KEY,
  TASK_STATUS_KEY,
  TASK_HIDE_DONE_KEY,
];