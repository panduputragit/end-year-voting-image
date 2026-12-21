// ponytail: legacy boolean remains supported until existing settings have been resaved.
export function isUploadClosed(settings: { uploadClosed?: boolean; uploadDeadline?: string | null }, now = Date.now()) {
  return !!settings.uploadClosed || !!(settings.uploadDeadline && now >= new Date(settings.uploadDeadline).getTime());
}
