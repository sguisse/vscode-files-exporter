export interface AnonymizeRule {
  pattern: string;
  replacement: string;
  extensions: string;
}

export type BlocLayoutStatus = 'Expanded' | 'Collapsed';

export type BlocLayoutMap = Record<string, BlocLayoutStatus>;

export interface ExportConfig {
  src: string;
  dest: string;
  base_filename: string;
  base_filename_icon?: string;
  enableToggledConfigInWorkspace?: boolean;
  format: string;
  max_file: string;
  max_chunk: string;
  groupByExt: boolean;
  copyGeneratedFilesToClipboard: boolean;
  generateTreeView: boolean;
  logConsole: boolean;
  logFile: boolean;
  inc_paths: string;
  exc_paths: string;
  inc_ext: string;
  exc_ext: string;
  useGitignore?: boolean;
  minify?: boolean;
  lineNumbers?: boolean;
  asciiTree?: boolean;
  compressContent?: boolean;
  headerText?: string;
  instructionFile?: string;
  stdoutMode?: boolean;
  overrideExistingExport?: boolean;
  notebook?: boolean;
  notebookId?: string;
  notebookAutoSync?: boolean;
  notebookAutoSyncHeadless?: boolean;
  includeTimestampInFilename?: boolean;
  anonymizeRules?: AnonymizeRule[];
  splitFileMaxLines?: string;
  splitFileMaxKb?: string;
  splitFilePattern?: string;
  BlocLayout?: BlocLayoutMap;
}

export interface HistoryEntry {
  id: string;
  repo: string;
  display: string;
  frozen: boolean;
  config: ExportConfig;
}

export interface ExtensionState {
  selectedPaths: string[];
}