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
    updatePaths(paths) { this.selectedPaths = paths || []; },
    updateHistory(history, selectedId) {
        this.historyList = history || [];
        this.currentSelectedId = selectedId || 'default';
    }
};