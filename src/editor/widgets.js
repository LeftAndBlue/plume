/**
 * 编辑器实时预览部件的统一入口（barrel）。
 * 具体实现按职责拆分至 ./widgets/ 子目录，保留本文件 re-export 以兼容既有调用方。
 */
export {
  setDocBaseEffect,
  docBaseField,
  setDocBase,
  blinkLine,
  currentDocBase,
  setLocalUrlConverter,
  resolveSrc,
} from './widgets/widget-utils.js';

export {
  TextWidget,
  TaskWidget,
  HrWidget,
  PageBreakWidget,
  TocWidget,
  MathWidget,
  DetailsWidget,
} from './widgets/basic-widgets.js';

export {
  formatImageMd,
  parseImageMd,
  setEditingImage,
  editingImageField,
  openImageLightbox,
  ImageWidget,
} from './widgets/image-widget.js';

export { TableWidget } from './widgets/table-widget.js';

export { FenceChipWidget, FenceLangWidget } from './widgets/fence-widget.js';
