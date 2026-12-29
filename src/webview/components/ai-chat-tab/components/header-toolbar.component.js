import { bridge } from '../../../js/core/vscode.bridge.js';
import { el, populateSelect } from '../ai-chat-state.js';

export class HeaderToolbarComponent {
    constructor(state, { onTargetChanged, onToggleHistory } = {}) {
        this.state = state;
        this.onTargetChanged = onTargetChanged;
        this.onToggleHistory = onToggleHistory;
    }

    init() {
        el('btn-ai-chat-open-targets-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'targets' });
        });
        el('ai-chat-target-select')?.addEventListener('change', (e) => {
            this.onTargetChanged?.(e.target.value);
        });
        el('btn-ai-chat-reload-config')?.addEventListener('click', () => {
            bridge.postMessage('aiChatReloadConfig');
        });
        el('btn-ai-chat-close-browser')?.addEventListener('click', () => {
            bridge.postMessage('aiChatCloseBrowser');
        });
        el('btn-ai-chat-open-validators-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'validators' });
        });
        el('btn-ai-chat-toggle-history')?.addEventListener('click', () => {
            this.onToggleHistory?.();
        });
        el('tab-main-ai-chat')?.addEventListener('click', () => {
            if (!this.state.bundle) {
                bridge.postMessage('aiChatLoadConfig');
            }
        });
    }

    populateTargets(targets, defaultTargetId) {
        const selectEl = el('ai-chat-target-select');
        populateSelect(selectEl, targets || [], selectEl?.value || defaultTargetId, 'name');
    }

    getSelectedTargetId() {
        return el('ai-chat-target-select')?.value || 'google-gemini';
    }

    setSelectedTargetId(targetId) {
        const selectEl = el('ai-chat-target-select');
        if (selectEl && targetId) {
            selectEl.value = targetId;
        }
    }

    updateDaemonStatus(daemonStatus) {
        const pill = el('ai-chat-daemon-pill');
        if (!pill || !daemonStatus) return;
        if (daemonStatus.running) {
            pill.textContent = `Chrome: Warm (${daemonStatus.openPages || 1} tab${daemonStatus.openPages === 1 ? '' : 's'})`;
            pill.className = 'ai-chat-pill ai-chat-pill-warm';
        } else {
            pill.textContent = 'Chrome: Idle';
            pill.className = 'ai-chat-pill ai-chat-pill-idle';
        }
    }

    updateProgress(progress) {
        const wrap = el('ai-chat-progress-wrap');
        const stepEl = el('ai-chat-progress-step');
        const barEl = el('ai-chat-progress-bar');
        const labelEl = el('ai-chat-progress-label');
        if (!wrap || !stepEl || !barEl || !labelEl) return;

        if (!progress || !progress.total) {
            wrap.hidden = true;
            return;
        }
        wrap.hidden = false;
        const step = Math.max(0, Math.min(progress.total, Number(progress.step) || 0));
        const total = Math.max(1, Number(progress.total) || 1);
        const pct = Math.round((step / total) * 100);

        stepEl.textContent = `${step}/${total}`;
        barEl.style.width = `${pct}%`;
        barEl.className = `ai-chat-progress-bar${progress.state === 'done' ? ' is-done' : (progress.state === 'error' ? ' is-error' : '')}`;
        const desc = progress.detail ? `${progress.label} — ${progress.detail}` : (progress.label || '');
        labelEl.textContent = desc;
        labelEl.title = desc;
    }
}
