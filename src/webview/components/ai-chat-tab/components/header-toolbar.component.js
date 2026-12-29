import { bridge } from '../../../js/core/vscode.bridge.js';
import { el } from '../ai-chat-state.js';
import { TargetComboboxComponent } from './target-combobox.component.js';

export class HeaderToolbarComponent {
    constructor(state, { onTargetChanged, onToggleHistory } = {}) {
        this.state = state;
        this.onTargetChanged = onTargetChanged;
        this.onToggleHistory = onToggleHistory;
        this.targetCombobox = new TargetComboboxComponent({
            onTargetChanged: (targetId) => {
                this.refreshDefaultTargetStar();
                this.onTargetChanged?.(targetId);
            }
        });
    }

    init() {
        this.targetCombobox.init();
        el('btn-ai-chat-set-default-target')?.addEventListener('click', () => {
            if (this.state.isBusy) return;
            const targetId = this.getSelectedTargetId();
            if (!targetId) return;
            bridge.postMessage('aiChatSetDefaultTarget', { targetId });
        });
        el('btn-ai-chat-open-targets-yaml')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenConfigFile', { kind: 'targets' });
        });
        el('btn-ai-chat-reload-config')?.addEventListener('click', () => {
            bridge.postMessage('aiChatReloadConfig');
        });
        el('btn-ai-chat-close-browser')?.addEventListener('click', () => {
            bridge.postMessage('aiChatDisconnectRuntime', { targetId: this.getSelectedTargetId() });
        });
        el('btn-ai-chat-manage-secret')?.addEventListener('click', () => {
            bridge.postMessage('aiChatManageProviderSecret', { targetId: this.getSelectedTargetId() });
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

    populateTargets(targets, defaultTargetId, preserveCurrent = true) {
        const currentSelected = preserveCurrent ? this.targetCombobox.selectedId : '';
        const hasCurrent = Boolean(currentSelected) && (targets || []).some((t) => t.id === currentSelected);
        this.targetCombobox.populate(targets || [], hasCurrent ? currentSelected : defaultTargetId);
        this.refreshDefaultTargetStar();
    }

    getSelectedTargetId() {
        return this.targetCombobox.getSelectedTargetId();
    }

    setSelectedTargetId(targetId) {
        this.targetCombobox.setSelectedTargetId(targetId);
        this.refreshDefaultTargetStar();
    }

    refreshDefaultTargetStar() {
        const btn = el('btn-ai-chat-set-default-target');
        const icon = el('ai-chat-set-default-target-icon');
        if (!btn) return;
        const selectedId = this.getSelectedTargetId();
        const defaultTargetId = this.state.bundle?.targetsDoc?.defaultTargetId || '';
        const isDefault = Boolean(selectedId && defaultTargetId && selectedId === defaultTargetId);
        btn.disabled = !selectedId || this.state.isBusy;
        btn.classList.toggle('is-default', isDefault);
        btn.setAttribute('aria-pressed', isDefault ? 'true' : 'false');
        if (icon) {
            icon.className = isDefault ? 'codicon codicon-star-full' : 'codicon codicon-star-empty';
        }
        btn.setAttribute(
            'data-tooltip',
            isDefault
                ? 'Default LLM target (selected automatically on startup)'
                : 'Set selected LLM as default target in targets.yaml'
        );
    }

    getSelectedTarget() {
        return this.targetCombobox.getSelectedTarget();
    }

    applyCapabilities(capabilities) {
        const disconnectBtn = el('btn-ai-chat-close-browser');
        if (disconnectBtn && capabilities) {
            disconnectBtn.hidden = !capabilities.supportsRuntimeDisconnect;
            disconnectBtn.setAttribute(
                'data-tooltip',
                capabilities.disconnectTooltip || 'Disconnect active AI Chat runtime'
            );
        }
        const secretBtn = el('btn-ai-chat-manage-secret');
        if (secretBtn) {
            const target = this.getSelectedTarget();
            const secretRef = String(target?.secretRef || '').trim();
            secretBtn.hidden = !secretRef;
            if (secretRef) {
                secretBtn.setAttribute(
                    'data-tooltip',
                    `Configure API key for ${target?.name || 'provider'} (SecretStorage alias: ${secretRef})`
                );
            }
        }
    }

    updateRuntimeStatus(runtimeStatus) {
        if (!runtimeStatus) return;
        this.state.runtimeStatus = runtimeStatus;
        const pill = el('ai-chat-daemon-pill');
        const disconnectBtn = el('btn-ai-chat-close-browser');
        if (pill) {
            pill.textContent = runtimeStatus.label || 'Idle';
            const cls = runtimeStatus.state === 'warm' || runtimeStatus.state === 'ready'
                ? 'ai-chat-pill-warm'
                : (runtimeStatus.state === 'error'
                    ? 'ai-chat-pill-error'
                    : (runtimeStatus.state === 'offline' ? 'ai-chat-pill-warn' : 'ai-chat-pill-idle'));
            pill.className = `ai-chat-pill ${cls}`;
            if (runtimeStatus.detail) {
                pill.setAttribute('data-tooltip', runtimeStatus.detail);
            }
        }
        if (disconnectBtn && typeof runtimeStatus.canDisconnect === 'boolean') {
            disconnectBtn.disabled = !runtimeStatus.canDisconnect;
        }
    }

    updateDaemonStatus(daemonStatus) {
        const activeTarget = this.getSelectedTarget();
        if (activeTarget && activeTarget.transport && activeTarget.transport !== 'playwright-web') {
            return;
        }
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
