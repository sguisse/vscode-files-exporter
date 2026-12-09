export const DEFAULT_BLOC_LAYOUT = {
  'block-history': 'Expanded',
  'block-sourcepaths': 'Expanded',
  'block-filters': 'Expanded',
  'block-destination': 'Expanded',
  'block-options': 'Expanded',
  'block-options-format': 'Expanded',
  'block-options-anonymization': 'Collapsed',
  'block-options-content': 'Collapsed',
  'block-options-logging': 'Collapsed',
  'block-options-ai-context': 'Collapsed',
  'costEstimationSection': 'Collapsed',
  'reportTableSection': 'Expanded',
  'reportGraphSection': 'Collapsed',
  'section-reports-block': 'Expanded',
  'section-exported-files': 'Expanded',
  'section-manifests-block': 'Expanded',
  'section-logs-block': 'Expanded',
  'section-terminal-cmd': 'Expanded',
  'section-terminal-logs': 'Expanded',
  'import-block-cmd': 'Expanded',
  'import-block-tree': 'Expanded',
  'import-block-files': 'Expanded',
  'import-block-metrics': 'Expanded',
  'import-block-python-logs': 'Expanded'
};

export function normalizeBlocLayout(rawLayout) {
  const merged = { ...DEFAULT_BLOC_LAYOUT };
  if (rawLayout && typeof rawLayout === 'object' && !Array.isArray(rawLayout)) {
    Object.keys(rawLayout).forEach((key) => {
      const val = rawLayout[key];
      if (val === 'Expanded' || val === 'Collapsed') {
        merged[key] = val;
      }
    });
  }
  const sorted = {};
  Object.keys(merged)
    .sort()
    .forEach((key) => {
      sorted[key] = merged[key];
    });
  return sorted;
}

export const state = {
  selectedPaths: [],
  historyList: [],
  defaultSettings: {},
  tooltipDelayValue: 400,
  lastGeneratedFilesPayload: null,
  currentSelectedId: 'default',
  isInitializing: true,
  pathListInvalid: false,
  totalExportedSourceFiles: 0,
  historyViewMode: 'scope-current-repo',
  currentRepo: '',
  osHome: '',
  predefinedInclusions: [],
  overrideMatch: { exists: false, folderName: null, configMd5: '' },
  blocLayout: normalizeBlocLayout(),
  updatePaths(paths) {
    this.selectedPaths = paths || [];
  },
  updateHistory(history, selectedId) {
    this.historyList = history || [];
    this.currentSelectedId = selectedId || 'default';
  }
};