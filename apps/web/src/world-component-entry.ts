if (new URLSearchParams(location.search).get('surface') === 'plugin-setting') {
  void import('./features/plugins/setting-frame');
} else {
  void import('./world-component-frame');
}
