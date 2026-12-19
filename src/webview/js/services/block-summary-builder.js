import { escapeHtml } from '../core/dom-safe.js';
import { AnonymizationManager } from './anonymization-manager.js';

export const BlockSummaryBuilder = {
  computeBlockSummary(blockId) {
    const truncate = (str, len = 200) => {
      if (!str) return '';
      return str.length > len ? str.substring(0, len) + '...' : str;
    };

    const collectAndFormatValues = (elementsMap, separator = '&nbsp;&nbsp;&nbsp;') => {
      const pieces = [];
      Object.keys(elementsMap).forEach(key => {
        const rawVal = elementsMap[key];
        const displayString = `${key}: ${truncate(String(rawVal))}`;
        pieces.push({ key, value: truncate(String(rawVal)), length: displayString.length });
      });
      pieces.sort((a, b) => a.length - b.length);

      const orderedKeys = ['Max', 'Gitignore', 'Inc', 'Exc', 'Format', 'Chunk', 'Split', 'Copy2Clip', 'Tree'];
      const orderedPieces = [];
      const remainingPieces = [];

      pieces.forEach(piece => {
        const html = `<strong>${escapeHtml(piece.key)}: </strong>${escapeHtml(piece.value)}`;
        if (orderedKeys.includes(piece.key)) {
          orderedPieces.push({ key: piece.key, html });
        } else {
          remainingPieces.push({ html });
        }
      });

      orderedPieces.sort((a, b) => orderedKeys.indexOf(a.key) - orderedKeys.indexOf(b.key));
      const finalPieces = orderedPieces.concat(remainingPieces);

      return finalPieces.map(p => p.html).join(separator);
    };

    switch (blockId) {
      case 'block-history': {
        const historyCombo = document.getElementById('historyCombo');
        if (!historyCombo) return '';
        let displayValue = '';
        if (historyCombo.options && historyCombo.options.length > 0) {
          const selectedOption = historyCombo.options[historyCombo.selectedIndex];
          if (selectedOption) {
            displayValue = selectedOption.textContent.trim();
          }
        }
        return collectAndFormatValues({ Profile: displayValue });
      }
      case 'block-sourcepaths': {
        const paths = (document.getElementById('pathList')?.value || '').split('\n').map(p => p.trim()).filter(p => p);
        if (paths.length === 0) return 'No paths defined';
        const lastParts = paths.map(path => path.split('/').pop().split('\\').pop());
        return collectAndFormatValues({
          Count: `${paths.length} target(s)`,
          Paths: lastParts.map(part => `/${part}`).join(', ')
        });
      }
      case 'block-filters': {
        const maxF = document.getElementById('maxFile')?.value || '';
        const incP = document.getElementById('incPaths')?.value || '';
        const excP = document.getElementById('excPaths')?.value || '';
        const summaryMap = {
          Max: `${maxF}KB`,
          Inc: incP.split('\n').join(', '),
          Exc: excP.split('\n').join(', ')
        };
        if (document.getElementById('useGitignore')?.checked) {
          summaryMap.Gitignore = true;
        }
        return collectAndFormatValues(summaryMap);
      }
      case 'block-destination': {
        const icon = (document.getElementById('baseFilenameIcon')?.value || '').trim();
        const preview = document.querySelector('#baseFilenameIconPreview img');
        const iconHtml = /^\p{Extended_Pictographic}(\uFE0F|\u200D\p{Extended_Pictographic})*$/u.test(icon)
          ? escapeHtml(icon)
          : preview && icon ? `<img src="${escapeHtml(preview.src)}" alt="Report icon" style="width: 16px; height: 16px; object-fit: contain; vertical-align: middle;">` : '';
        const settings = {};
        if (document.getElementById('enableToggledConfigInWorkspace')?.checked) settings['Toggable config'] = 'On';
        if (document.getElementById('overrideExistingExport')?.checked) settings['Override existing'] = 'On';
        if (document.getElementById('includeTimestampInFilename')?.checked) settings['Timestamp in filename'] = 'On';
        if (document.getElementById('notebook')?.checked) settings.Notebook = 'On';
        if (document.getElementById('notebook')?.checked && document.getElementById('notebookAutoSync')?.checked) settings['Auto Sync'] = 'On';
        if (document.getElementById('notebookHeadlessSync')?.checked) settings['Headless Sync'] = 'On';
        const notebookId = (document.getElementById('notebookId')?.value || '').trim();
        if (notebookId) settings['Notebook ID'] = notebookId;
        return [iconHtml, collectAndFormatValues(settings, ' &nbsp; '), collectAndFormatValues({
          Folder: document.getElementById('destDir')?.value || 'Not configured',
          Filename: document.getElementById('baseFilename')?.value || 'export'
        }, ' &nbsp; ')].filter(Boolean).join(' &nbsp; ');
      }
      case 'block-options': {
        const chunk = document.getElementById('maxChunk')?.value || null;
        const summaryMap = {
          Format: (document.getElementById('format')?.value || 'yaml').toUpperCase(),
          Chunk: chunk ? `${chunk}KB` : 'Not configured',
          Split: document.getElementById('splitChunkByFileExtension')?.checked,
          Copy2Clip: document.getElementById('copyGeneratedFilesToClipboard')?.checked,
          Tree: document.getElementById('generateTreeView')?.checked,
          Logs: document.getElementById('generateLogConsole')?.checked,
          LogsFile: document.getElementById('generateLogFile')?.checked
        };

        if (document.getElementById('minify')?.checked) summaryMap.Minify = true;
        if (document.getElementById('lineNumbers')?.checked) summaryMap.LineNums = true;
        if (document.getElementById('asciiTree')?.checked) summaryMap.AsciiTree = true;
        if (document.getElementById('compressContent')?.checked) summaryMap.Compress = true;
        if (document.getElementById('stdoutMode')?.checked) summaryMap.Stdout = true;

        const anonRulesCount = AnonymizationManager.getRules().length;
        if (anonRulesCount > 0) summaryMap.Anon = `${anonRulesCount} rule(s)`;

        const splitLines = Number(document.getElementById('splitFileMaxLines')?.value || 0);
        const splitKb = Number(document.getElementById('splitFileMaxKb')?.value || 0);
        if (splitLines > 0) summaryMap.SplitLines = `${splitLines}`;
        if (splitKb > 0) summaryMap.SplitKB = `${splitKb}KB`;

        return collectAndFormatValues(summaryMap);
      }
      case 'block-options-format': {
        const chunk = document.getElementById('maxChunk')?.value || '0';
        return collectAndFormatValues({
          Format: (document.getElementById('format')?.value || 'yaml').toUpperCase(),
          Chunk: `${chunk}KB`,
          Split: !!document.getElementById('splitChunkByFileExtension')?.checked,
          Tree: !!document.getElementById('generateTreeView')?.checked
        });
      }
      case 'block-options-anonymization': {
        const count = AnonymizationManager.getRules().length;
        return count > 0 ? collectAndFormatValues({ Rules: `${count} active` }) : 'No rules';
      }
      case 'block-options-content': {
        const summaryMap = {};
        if (document.getElementById('minify')?.checked) summaryMap.Minify = 'On';
        if (document.getElementById('lineNumbers')?.checked) summaryMap.LineNums = 'On';
        if (document.getElementById('compressContent')?.checked) summaryMap.Compress = 'On';
        return Object.keys(summaryMap).length > 0 ? collectAndFormatValues(summaryMap) : 'None';
      }
      case 'block-options-logging': {
        const summaryMap = {};
        if (document.getElementById('copyGeneratedFilesToClipboard')?.checked) summaryMap.Copy2Clip = 'On';
        if (document.getElementById('generateLogConsole')?.checked) summaryMap.LogConsole = 'On';
        if (document.getElementById('generateLogFile')?.checked) summaryMap.LogFile = 'On';
        if (document.getElementById('stdoutMode')?.checked) summaryMap.Stdout = 'On';
        return Object.keys(summaryMap).length > 0 ? collectAndFormatValues(summaryMap) : 'None';
      }
      case 'block-options-ai-context': {
        const summaryMap = {};
        if (document.getElementById('asciiTree')?.checked) summaryMap.AsciiTree = 'On';
        const header = (document.getElementById('headerText')?.value || '').trim();
        const instruction = (document.getElementById('instructionFile')?.value || '').trim();
        if (header) summaryMap.Header = truncate(header, 40);
        if (instruction) summaryMap.Instruction = truncate(instruction, 40);
        return Object.keys(summaryMap).length > 0 ? collectAndFormatValues(summaryMap) : 'None';
      }
      case 'costEstimationSection': {
        const rows = Array.from(document.querySelectorAll('#pricingTableBody tr'));
        if (rows.length === 0) return 'No metrics';
        const metrics = {};
        rows.forEach(r => {
          const cells = r.querySelectorAll('td');
          if (cells.length >= 3) {
            metrics[cells[1].innerText] = cells[2].innerText;
          }
        });
        return collectAndFormatValues(metrics);
      }
      case 'reportTableSection': {
        const rows = Array.from(document.querySelectorAll('#reportTableBody tr'));
        let treeStr = '';
        const nodes = Array.from(document.querySelectorAll('#view-tree-content .tree-item, #view-tree-content .tree-folder')).length;
        if (nodes > 0) treeStr = ` | Tree: ${nodes} elements`;
        if (rows.length === 0) return 'Empty Report' + treeStr;
        const summaryExts = {};
        rows.slice(0, 3).forEach(r => {
          const cells = r.querySelectorAll('td');
          if (cells.length >= 2) summaryExts[cells[0].innerText] = cells[1].innerText;
        });
        return collectAndFormatValues(summaryExts) + treeStr;
      }
      case 'reportGraphSection':
        return 'Pie-chart active';
      case 'section-exported-files': {
        const links = Array.from(document.querySelectorAll('#exportedFilesList a, #exportedFilesList div'));
        return collectAndFormatValues({ Chunks: `${links.length} files` });
      }
      case 'section-manifests-block': {
        const items = Array.from(document.querySelectorAll('#manifestsList div')).length;
        return collectAndFormatValues({ Manifests: `${items} items` });
      }
      case 'section-logs-block': {
        const lines = Array.from(document.querySelectorAll('#logsList div')).length;
        return collectAndFormatValues({ Files: `${lines} items` });
      }
      case 'section-reports-block': {
        const rCount = Array.from(document.querySelectorAll('#reportsList div')).length;
        return collectAndFormatValues({ Reports: `${rCount} items` });
      }
      case 'section-terminal-cmd': {
        const len = (document.getElementById('terminal-cmd')?.innerText || '').length;
        return collectAndFormatValues({ CmdSize: `${len} chars` });
      }
      case 'section-terminal-logs': {
        const lines = (document.getElementById('terminal')?.innerText || '').split('\n').filter(l => l.trim()).length;
        return collectAndFormatValues({ Lines: `${lines} log rows` });
      }
      default:
        return '';
    }
  }
};