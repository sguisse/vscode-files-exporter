import { bridge } from '../../../js/core/vscode.bridge.js';
import { el } from '../ai-chat-state.js';
import { TargetComboboxComponent } from './target-combobox.component.js';

export class HeaderToolbarComponent {
    constructor(state, { onTargetChanged, onToggleHistory } = {}) {
        this.state = state;
        this.onTargetChanged = onTargetChanged;
        this.onToggleHistory = onToggleHistory;
        this.progressSteps = new Map();
        this.lastProgress = null;
        this.targetCombobox = new TargetComboboxComponent({
            onTargetChanged: (targetId) => {
                this.refreshDefaultTargetStar();
                this.onTargetChanged?.(targetId);
            }
        });
    }

    init() {
        this.targetCombobox.init();
        el('ai-chat-progress-toggle')?.addEventListener('click', () => {
            const toggle = el('ai-chat-progress-toggle');
            const steps = el('ai-chat-progress-steps');
            if (!toggle || !steps) return;
            steps.hidden = !steps.hidden;
            toggle.setAttribute('aria-expanded', String(!steps.hidden));
        });
        this.updateProgress(null);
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
        const stepEl = el('ai-chat-progress-step');
        const barEl = el('ai-chat-progress-bar');
        const labelEl = el('ai-chat-progress-label');
        const stepsEl = el('ai-chat-progress-steps');
        if (!stepEl || !barEl || !labelEl || !stepsEl) return;

        const total = Math.max(0, Number(progress?.total) || 0);
        const step = Math.max(0, Math.min(total, Number(progress?.step) || 0));
        if (!progress || (progress.state === 'running' && this.lastProgress
            && (this.lastProgress.state !== 'running' || total !== this.lastProgress.total || (step > 0 && step < this.lastProgress.step)))) {
            this.progressSteps.clear();
        }
        if (progress) {
            const previousStep = this.lastProgress?.step || 0;
            const stepKey = step || Array.from(this.progressSteps.keys()).at(-1) || 0;
            if (step > previousStep) {
                for (const [number, item] of this.progressSteps) {
                    if (number < step && item.status === 'running') item.status = 'done';
                }
            }
            const previous = this.progressSteps.get(stepKey);
            this.progressSteps.set(stepKey, {
                label: (progress.state !== 'running' && previous?.label) || progress.label || 'Task',
                status: progress.state === 'error'
                    ? (/cancel|stop/i.test(progress.label || '') ? 'stopped' : 'error')
                    : (progress.state === 'done' ? 'done' : 'running'),
                detail: progress.detail || ''
            });
        }
        this.lastProgress = progress ? { step, total, state: progress.state } : null;
        stepEl.textContent = `${step}/${total}`;
        barEl.style.width = `${total ? Math.round((step / total) * 100) : 0}%`;
        barEl.className = `ai-chat-progress-bar${progress?.state === 'done' ? ' is-done' : (progress?.state === 'error' ? ' is-error' : '')}`;
        const desc = progress ? (progress.detail ? `${progress.label} — ${progress.detail}` : (progress.label || '')) : 'No activity yet';
        labelEl.textContent = desc;
        labelEl.title = desc;

        stepsEl.replaceChildren();
        for (const [number, item] of this.progressSteps) {
            const row = document.createElement('li');
            row.className = 'ai-chat-progress-item';
            const name = document.createElement('span');
            name.className = 'ai-chat-progress-item-name';
            name.textContent = `${number ? `${number}. ` : ''}${item.label}`;
            name.title = item.detail;
            const status = document.createElement('span');
            status.className = `ai-chat-progress-item-status is-${item.status}`;
            status.textContent = { running: 'Running', done: 'Done', error: 'Failed', stopped: 'Stopped' }[item.status];
            row.append(name, status);
            stepsEl.appendChild(row);
        }
        if (!this.progressSteps.size) {
            const row = document.createElement('li');
            row.className = 'ai-chat-progress-empty';
            row.textContent = 'No steps yet';
            stepsEl.appendChild(row);
        }
    }
}
