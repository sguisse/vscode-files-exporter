import * as fs from 'fs/promises';
import { existsSync } from 'fs';
import * as path from 'path';
import { HistoryEntry, ExportConfig } from '../interfaces/export.interface';

const TEAM_PROFILES_REL_PATH = path.join('.vscode', 'files-exporter.profiles.json');
const TEAM_PROFILE_ID_PREFIX = 'team:';

export class HistoryService {
  constructor(private readonly historyFilePath: string) {}

  /**
   * Loads version-controlled team profiles from `<workspaceRoot>/.vscode/files-exporter.profiles.json`
   * if present, expanding `${workspaceFolder}` placeholders and marking them frozen by default.
   */
  public async loadTeamProfiles(workspaceRoot?: string, currentRepo?: string): Promise<HistoryEntry[]> {
    if (!workspaceRoot) {
      return [];
    }
    const teamFile = path.join(workspaceRoot, TEAM_PROFILES_REL_PATH);
    if (!existsSync(teamFile)) {
      return [];
    }

    try {
      const raw = await fs.readFile(teamFile, 'utf8');
      const parsed = JSON.parse(raw.trim() || '{}');
      const rawList = Array.isArray(parsed) ? parsed : (Array.isArray(parsed.profiles) ? parsed.profiles : []);
      const expandWs = (val: unknown): string =>
        typeof val === 'string' ? val.replace(/\$\{workspaceFolder\}/g, workspaceRoot) : '';

      return rawList
        .filter((item: any) => item && item.config)
        .map((item: any, idx: number): HistoryEntry => {
          const rawId = String(item.id || `profile-${idx + 1}`).trim();
          const id = rawId.startsWith(TEAM_PROFILE_ID_PREFIX) ? rawId : `${TEAM_PROFILE_ID_PREFIX}${rawId}`;
          const cfg = item.config || {};
          return {
            id,
            repo: currentRepo || path.basename(workspaceRoot),
            display: `👥 [Team] ${String(item.display || rawId)}`,
            frozen: true,
            config: {
              ...cfg,
              src: expandWs(cfg.src || workspaceRoot),
              dest: expandWs(cfg.dest || path.join(workspaceRoot, '.file-exporter', 'exported-files')),
              instructionFile: expandWs(cfg.instructionFile || '')
            }
          };
        });
    } catch {
      return [];
    }
  }

  public async getFullWrapper(currentRepo?: string, workspaceRoot?: string): Promise<any> {
    let parsed: any = {};
    if (existsSync(this.historyFilePath)) {
      try {
        const fileData = await fs.readFile(this.historyFilePath, 'utf8');
        parsed = JSON.parse(fileData.trim() || '{}');
      } catch {
        parsed = {};
      }
    }

    if (!parsed.config) {
      parsed.config = {};
    }
    if (!parsed.config.repo) {
      parsed.config.repo = [];
    }
    if (!parsed.history) {
      parsed.history = [];
    }

    if (currentRepo) {
      let repoEntry = parsed.config.repo.find((r: any) => r.repo === currentRepo);
      if (!repoEntry) {
        repoEntry = {
          repo: currentRepo,
          lastRunConfigId: parsed.config.lastRunConfigId || 'default',
          historyViewMode: parsed.config.historyViewMode || 'scope-current-repo'
        };
        parsed.config.repo.push(repoEntry);
      }
    }

    if (workspaceRoot) {
      const teamProfiles = await this.loadTeamProfiles(workspaceRoot, currentRepo);
      if (teamProfiles.length > 0) {
        const userHistory = parsed.history.filter(
          (h: any) => !String(h.id || '').startsWith(TEAM_PROFILE_ID_PREFIX)
        );
        parsed.history = [...teamProfiles, ...userHistory];
      }
    }

    return parsed;
  }

  private async writeWrapper(wrapper: any): Promise<void> {
    await fs.mkdir(path.dirname(this.historyFilePath), { recursive: true });
    // Never persist ephemeral team profiles into the user's personal history file
    wrapper.history = wrapper.history
      .filter((h: any) => !String(h.id || '').startsWith(TEAM_PROFILE_ID_PREFIX))
      .map((h: any) => ({
        id: h.id,
        repo: h.repo || 'unknown',
        display: h.display,
        frozen: h.frozen || false,
        config: h.config
      }));
    await fs.writeFile(this.historyFilePath, JSON.stringify(wrapper, null, 2), 'utf8');
  }

  public async loadHistory(): Promise<HistoryEntry[]> {
    const wrapper = await this.getFullWrapper();
    return wrapper.history;
  }

  public async getLastRunConfigId(repo: string): Promise<string> {
    const wrapper = await this.getFullWrapper(repo);
    const repoEntry = wrapper.config.repo.find((r: any) => r.repo === repo);
    return repoEntry ? repoEntry.lastRunConfigId : 'default';
  }

  public async setHistoryViewMode(mode: string, repo: string): Promise<void> {
    const wrapper = await this.getFullWrapper(repo);
    const repoEntry = wrapper.config.repo.find((r: any) => r.repo === repo);
    if (repoEntry) {
      repoEntry.historyViewMode = mode;
    }
    await this.writeWrapper(wrapper);
  }

  public async updateBlocLayout(
    id: string | undefined,
    blocLayout: Record<string, 'Expanded' | 'Collapsed'>,
    repo?: string
  ): Promise<HistoryEntry[] | null> {
    if (!id || id === 'default' || id.startsWith(TEAM_PROFILE_ID_PREFIX)) {
      return null;
    }
    if (!blocLayout || typeof blocLayout !== 'object') {
      return null;
    }

    const wrapper = await this.getFullWrapper(repo);
    const entry = wrapper.history.find((h: any) => h.id === id);
    if (!entry || entry.frozen) {
      return null;
    }

    const sanitized: Record<string, 'Expanded' | 'Collapsed'> = {};
    for (const [blockId, status] of Object.entries(blocLayout)) {
      if (status === 'Expanded' || status === 'Collapsed') {
        sanitized[blockId] = status;
      }
    }

    entry.config = {
      ...(entry.config || {}),
      BlocLayout: sanitized
    };
    await this.writeWrapper(wrapper);
    return wrapper.history;
  }

  public async saveHistory(formData: any, currentHistoryId: string | undefined, repo: string): Promise<{ history: HistoryEntry[], selectedId: string }> {
    const wrapper = await this.getFullWrapper(repo);
    const uiConfig = this.mapFormDataToConfig(formData);

    if (currentHistoryId && currentHistoryId !== 'default' && !currentHistoryId.startsWith(TEAM_PROFILE_ID_PREFIX)) {
      const existingIndex = wrapper.history.findIndex((h: any) => h.id === currentHistoryId);
      if (existingIndex !== -1 && !wrapper.history[existingIndex].frozen) {
        wrapper.history[existingIndex].config = uiConfig;

        const repoEntry = wrapper.config.repo.find((r: any) => r.repo === repo);
        if (repoEntry) {
          repoEntry.lastRunConfigId = currentHistoryId;
        }

        await this.writeWrapper(wrapper);
        return { history: wrapper.history, selectedId: currentHistoryId };
      }
    }

    const finalSelectedId = currentHistoryId || 'default';
    const repoEntry = wrapper.config.repo.find((r: any) => r.repo === repo);
    if (repoEntry) {
      repoEntry.lastRunConfigId = finalSelectedId;
    }

    await this.writeWrapper(wrapper);
    return { history: wrapper.history, selectedId: finalSelectedId };
  }

  public async duplicateEntry(id: string, repo: string): Promise<{ history: HistoryEntry[], newId: string }> {
    const wrapper = await this.getFullWrapper(repo);
    const target = wrapper.history.find((h: any) => h.id === id);
    if (!target) return { history: wrapper.history, newId: id };

    const newId = new Date().toISOString() + '-copy';
    const newEntry: HistoryEntry = {
      id: newId,
      repo: repo,
      display: `${target.display} copy`,
      frozen: false,
      config: JSON.parse(JSON.stringify(target.config))
    };

    wrapper.history = [newEntry, ...wrapper.history];
    await this.writeWrapper(wrapper);
    return { history: wrapper.history, newId };
  }

  public async addNewEntry(defaultConfig: ExportConfig, workspaceName: string, repo: string, customName?: string): Promise<{ history: HistoryEntry[], newId: string }> {
    const wrapper = await this.getFullWrapper(repo);
    const now = new Date();
    const pad = (n: number) => n.toString().padStart(2, '0');
    const displayName = customName || `${pad(now.getMonth() + 1)}/${pad(now.getDate())}-${pad(now.getHours())}:${pad(now.getMinutes())} --> ${workspaceName} --> ⚙️ New config`;

    const newId = now.toISOString();
    const newEntry: HistoryEntry = {
      id: newId,
      repo: repo,
      display: displayName,
      frozen: false,
      config: JSON.parse(JSON.stringify(defaultConfig))
    };

    wrapper.history = [newEntry, ...wrapper.history];
    await this.writeWrapper(wrapper);
    return { history: wrapper.history, newId };
  }

  public async toggleFreeze(id: string, isFrozen: boolean): Promise<HistoryEntry[]> {
    const wrapper = await this.getFullWrapper();
    const entry = wrapper.history.find((h: any) => h.id === id);
    if (entry) {
      entry.frozen = isFrozen;
      await this.writeWrapper(wrapper);
    }
    return wrapper.history;
  }

  public async updateEntryDisplay(id: string, newDisplay: string): Promise<HistoryEntry[]> {
    const wrapper = await this.getFullWrapper();
    const entry = wrapper.history.find((h: any) => h.id === id);
    if (entry) {
      entry.display = newDisplay;
      await this.writeWrapper(wrapper);
    }
    return wrapper.history;
  }

  public async removeEntry(id: string): Promise<HistoryEntry[]> {
    const wrapper = await this.getFullWrapper();
    wrapper.history = wrapper.history.filter((h: any) => h.id !== id);

    if (wrapper.config && wrapper.config.repo) {
      wrapper.config.repo.forEach((r: any) => {
        if (r.lastRunConfigId === id) {
          r.lastRunConfigId = 'default';
        }
      });
    }

    await this.writeWrapper(wrapper);
    return wrapper.history;
  }

  public async clearHistory(): Promise<void> {
    const wrapper = await this.getFullWrapper();
    wrapper.history = [];
    if (wrapper.config && wrapper.config.repo) {
      wrapper.config.repo.forEach((r: any) => {
        r.lastRunConfigId = 'default';
      });
    }
    await this.writeWrapper(wrapper);
  }

  public async softClearHistory(): Promise<void> {
    if (existsSync(this.historyFilePath)) {
      const now = new Date();
      const pad = (n: number) => n.toString().padStart(2, '0');
      const timestamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
      const backupPath = `${this.historyFilePath}.${timestamp}.del`;
      await fs.copyFile(this.historyFilePath, backupPath);
    }
  }

  private sanitizeBlocLayout(raw: unknown): Record<string, 'Expanded' | 'Collapsed'> | undefined {
    if (!raw || typeof raw !== 'object') {
      return undefined;
    }
    const sanitized: Record<string, 'Expanded' | 'Collapsed'> = {};
    for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
      if (value === 'Expanded' || value === 'Collapsed') {
        sanitized[key] = value;
      }
    }
    return Object.keys(sanitized).length > 0 ? sanitized : undefined;
  }

  private mapFormDataToConfig(formData: any): ExportConfig {
    const blocLayout = this.sanitizeBlocLayout(formData.BlocLayout);
    return {
      src: formData.paths.join(', '),
      dest: formData.destDir,
      base_filename: formData.baseFilename?.trim() || '',
      base_filename_icon: formData.baseFilenameIcon?.trim() || '',
      enableToggledConfigInWorkspace: !!formData.enableToggledConfigInWorkspace,
      format: formData.format,
      max_file: formData.maxFile,
      max_chunk: formData.maxChunk,
      groupByExt: formData.groupByExt,
      copyGeneratedFilesToClipboard: formData.copyGeneratedFilesToClipboard,
      generateTreeView: formData.generateTreeView,
      logConsole: formData.logConsole,
      logFile: formData.logFile,
      inc_paths: formData.incPaths,
      exc_paths: formData.excPaths,
      inc_ext: formData.incExts,
      exc_ext: formData.excExts,
      useGitignore: !!formData.useGitignore,
      minify: !!formData.minify,
      lineNumbers: !!formData.lineNumbers,
      asciiTree: !!formData.asciiTree,
      compressContent: !!formData.compressContent,
      headerText: formData.headerText || '',
      instructionFile: formData.instructionFile || '',
      stdoutMode: !!formData.stdoutMode,
      overrideExistingExport: !!formData.overrideExistingExport,
      notebook: !!formData.notebook,
      notebookId: formData.notebookId || '',
      notebookAutoSync: !!formData.notebookAutoSync,
      notebookAutoSyncHeadless: !!formData.notebookAutoSyncHeadless,
      includeTimestampInFilename: formData.includeTimestampInFilename !== false,
      anonymizeRules: Array.isArray(formData.anonymizeRules) ? formData.anonymizeRules : [],
      splitFileMaxLines: String(formData.splitFileMaxLines ?? '0'),
      splitFileMaxKb: String(formData.splitFileMaxKb ?? '0'),
      splitFilePattern: formData.splitFilePattern || '',
      ...(blocLayout ? { BlocLayout: blocLayout } : {})
    };
  }
}