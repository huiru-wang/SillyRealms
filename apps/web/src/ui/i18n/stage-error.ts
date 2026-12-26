export function stageErrorMessage(message: string, translate: (key: string) => string, exists: (key: string) => boolean): string {
  if (message.includes('；')) {
    const parts = message.split('；').filter(Boolean);
    // Only recognized application errors use the aggregate protocol. Author diagnostics stay literal.
    if (parts.some(item => exists('errors:codes.' + item) || exists(item))) {
      return parts.map(item => stageErrorMessage(item, translate, exists)).join(translate('stage:common.errorSeparator'));
    }
  }
  const known = message === 'THREAD_BUSY' ? 'RUN_ALREADY_ACTIVE'
    : message === 'MODEL_REQUIRED' ? 'NARRATIVE_MODEL_NOT_CONFIGURED'
    : message === 'PRESET_MISSING' ? 'PRESET_UNAVAILABLE' : message;
  const code = 'errors:codes.' + known;
  if (exists(code)) return translate(code);
  return exists(message) ? translate(message) : message;
}
