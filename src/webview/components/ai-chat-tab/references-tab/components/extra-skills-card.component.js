import { bridge } from '../../../../js/core/vscode.bridge.js';
import { escapeHtml, escapeAttr } from '../../../../js/core/dom-safe.js';
import {
    el,
    normalizeNotebookKey,
    normalizeNotebookSortMode,
    getNotebookSortMetaLabel,
    parseNotebookDateMs,
    compareNullableSortNumbers,
    estimateTokens,
    savePersistedReferencesForRepo
} from '../../ai-chat-state.js';
import {
    bindReferenceCopyButtons,
    copySelectedReferenceTitles,
    referenceCopyButtonHtml,
    referenceTitle
} from './reference-copy.component.js';

// Output skills and their <output> checkbox, in display order.
const OUTPUT_SKILL_INPUTS = {
    'git-patch-manifest-builder': 'ai-chat-inject-skill-patch',
    'missing-files-list-builder': 'ai-chat-inject-skill-missing'
};

function uncheckOutputSkill(inputId) {
    const input = el(inputId);
    if (!input?.checked) return false;
    input.checked = false;
    input.dispatchEvent(new Event('change'));
    return true;
}

export class ExtraSkillsCardComponent {
    constructor(state, { onOpenSkillModal, onSelectionChanged } = {}) {
        this.state = state;
        this.onOpenSkillModal = onOpenSkillModal;
        this.onSelectionChanged = onSelectionChanged;
    }

    init() {
        el('btn-ai-chat-ref-skills-toggle')?.addEventListener('click', () => {
            this.setCollapsed(!this.state.extraSkillsCardCollapsed);
        });
        el('btn-ai-chat-ref-skills-new')?.addEventListener('click', () => {
            bridge.postMessage('aiChatPromptCreateExtraSkill');
        });
        el('btn-ai-chat-ref-skills-open-dir')?.addEventListener('click', () => {
            bridge.postMessage('aiChatOpenSkillsDir');
        });
        el('btn-ai-chat-ref-skills-copy')?.addEventListener('click', () => {
            const lines = this.selectedReferenceTitles();
            if (lines.length) copySelectedReferenceTitles(lines, 'Selected Extra Skill titles');
        });
        el('btn-ai-chat-ref-skills-clear')?.addEventListener('click', () => {
            const unchecked = Object.values(OUTPUT_SKILL_INPUTS).filter(uncheckOutputSkill).length;
            if (this.state.selectedExtraSkillIds.length === 0 && unchecked === 0) return;
            this.state.selectedExtraSkillIds = [];
            this.state.reattachedSkillIds.clear();
            savePersistedReferencesForRepo(this.state);
            this.render();
            this.onSelectionChanged?.();
        });
        el('ai-chat-ref-skills-search')?.addEventListener('input', (e) => {
            this.state.extraSkillSearchQuery = String(e.target?.value || '');
            this.render();
        });
        el('ai-chat-ref-skills-sort')?.addEventListener('change', (e) => {
            this.state.extraSkillSortMode = normalizeNotebookSortMode(e.target?.value);
            savePersistedReferencesForRepo(this.state);
            this.render();
        });
    }

    setCollapsed(collapsed) {
        this.state.extraSkillsCardCollapsed = Boolean(collapsed);
        const card = el('ai-chat-ref-skills-card');
        const body = el('ai-chat-ref-skills-body');
        const btn = el('btn-ai-chat-ref-skills-toggle');
        const chev = el('ai-chat-ref-skills-chevron');
        if (card) card.classList.toggle('is-collapsed', this.state.extraSkillsCardCollapsed);
        if (body) body.hidden = this.state.extraSkillsCardCollapsed;
        if (btn) btn.setAttribute('aria-expanded', this.state.extraSkillsCardCollapsed ? 'false' : 'true');
        if (chev) chev.className = this.state.extraSkillsCardCollapsed ? 'codicon codicon-chevron-right' : 'codicon codicon-chevron-down';
    }

    syncSortControl() {
        const skillsSortEl = el('ai-chat-ref-skills-sort');
        if (skillsSortEl) {
            skillsSortEl.value = normalizeNotebookSortMode(this.state.extraSkillSortMode);
        }
    }

    sortByMode(list, mode = this.state.extraSkillSortMode) {
        const normalized = normalizeNotebookSortMode(mode);
        const labelOf = (s) => String(s?.name || s?.id || '');
        const compareAlpha = (a, b) => {
            const cmp = normalizeNotebookKey(labelOf(a)).localeCompare(normalizeNotebookKey(labelOf(b)), undefined, { numeric: true, sensitivity: 'base' });
            return cmp !== 0 ? cmp : labelOf(a).localeCompare(labelOf(b), undefined, { numeric: true, sensitivity: 'variant' });
        };
        if (normalized === 'alpha-asc') {
            return [...(list || [])].sort(compareAlpha);
        }
        if (normalized === 'alpha-desc') {
            return [...(list || [])].sort((a, b) => compareAlpha(b, a));
        }
        if (normalized === 'created-desc' || normalized === 'created-asc') {
            const desc = normalized === 'created-desc';
            return [...(list || [])].sort((a, b) => {
                const cmp = compareNullableSortNumbers(parseNotebookDateMs(a.createdAt), parseNotebookDateMs(b.createdAt), desc);
                return cmp !== 0 ? cmp : compareAlpha(a, b);
            });
        }
        const desc = normalized === 'modified-desc';
        return [...(list || [])].sort((a, b) => {
            const modCmp = compareNullableSortNumbers(parseNotebookDateMs(a.modifiedAt), parseNotebookDateMs(b.modifiedAt), desc);
            if (modCmp !== 0) return modCmp;
            const createdCmp = compareNullableSortNumbers(parseNotebookDateMs(a.createdAt), parseNotebookDateMs(b.createdAt), desc);
            return createdCmp !== 0 ? createdCmp : compareAlpha(a, b);
        });
    }

    getExtraSkills() {
        const list = Array.isArray(this.state.bundle?.extraSkills) ? this.state.bundle.extraSkills : [];
        const builtins = Object.values(this.state.bundle?.skills || {});
        return this.sortByMode([...list, ...builtins], this.state.extraSkillSortMode);
    }

    findById(skillId) {
        return this.getExtraSkills().find((s) => s.id === skillId) || null;
    }

    getTickedOutputSkillIds() {
        return new Set(Object.keys(OUTPUT_SKILL_INPUTS).filter((id) => el(OUTPUT_SKILL_INPUTS[id])?.checked));
    }

    // Ticked output skills come first, then the other selected skills, then missing references.
    getSelectedItems(allSkills = this.getExtraSkills()) {
        const byId = new Map(allSkills.map((s) => [s.id, s]));
        const selectedSet = new Set(this.state.selectedExtraSkillIds);
        const selectedPresent = allSkills.filter((s) => selectedSet.has(s.id));
        const missingSelected = this.state.selectedExtraSkillIds
            .filter((id) => !byId.has(id))
            .map((id) => ({ id, name: id, description: '', instructions: '', missingSkill: true }));
        const ticked = this.getTickedOutputSkillIds();
        const pinned = Object.keys(OUTPUT_SKILL_INPUTS)
            .filter((id) => byId.has(id) && (selectedSet.has(id) || ticked.has(id)))
            .map((id) => byId.get(id));
        return [...pinned, ...selectedPresent.filter((s) => !pinned.includes(s)), ...missingSelected];
    }

    selectedReferenceTitles() {
        return this.getSelectedItems().map((skill) => referenceTitle('skill', skill.name || skill.id));
    }

    hasPatchConflict(skill) {
        if (!skill) return false;
        const patchInjected = Boolean(el('ai-chat-inject-skill-patch')?.checked);
        const outputText = String(el('ai-chat-output-text')?.value || '');
        const outputIsPatch = patchInjected || /unified\s+git\s+diff|git\s+apply|```diff/i.test(outputText);
        if (!outputIsPatch) return false;
        const body = `${skill.description || ''}\n${skill.instructions || ''}`;
        return /no\s+diff|plain\s+prose|free-?form|markdown\s+report\s+only|do\s+not\s+output\s+a?\s*patch/i.test(body);
    }

    toggleSelection(skillId) {
        const id = String(skillId || '').trim();
        if (!id) return;
        const wasTicked = uncheckOutputSkill(OUTPUT_SKILL_INPUTS[id]);
        if (wasTicked || this.state.selectedExtraSkillIds.includes(id)) {
            this.state.selectedExtraSkillIds = this.state.selectedExtraSkillIds.filter((item) => item !== id);
            this.state.reattachedSkillIds.delete(id);
        } else {
            this.state.selectedExtraSkillIds = [...this.state.selectedExtraSkillIds, id];
            this.state.reattachedSkillIds.add(id);
        }
        savePersistedReferencesForRepo(this.state);
        this.render();
        this.onSelectionChanged?.();
    }

    render() {
        const listEl = el('ai-chat-ref-skills-list');
        const countEl = el('ai-chat-ref-skills-count');
        const metaEl = el('ai-chat-ref-skills-meta');
        const clearBtn = el('btn-ai-chat-ref-skills-clear');
        if (!listEl) return;

        const allSkills = this.getExtraSkills();
        const queryNorm = normalizeNotebookKey(this.state.extraSkillSearchQuery);
        const matchesQuery = (s) => {
            if (!queryNorm) return true;
            return normalizeNotebookKey(`${s.name || ''} ${s.id || ''} ${s.description || ''}`).includes(queryNorm);
        };

        const selectedItems = this.getSelectedItems(allSkills);
        const ticked = this.getTickedOutputSkillIds();
        const unselectedItems = allSkills.filter((s) => !selectedItems.includes(s) && matchesQuery(s));
        const copyAllBtn = el('btn-ai-chat-ref-skills-copy');
        if (copyAllBtn) copyAllBtn.disabled = selectedItems.length === 0;

        if (countEl) {
            countEl.textContent = `${selectedItems.length} selected`;
            countEl.className = selectedItems.length > 0 ? 'ai-chat-pill ai-chat-pill-warm' : 'ai-chat-pill ai-chat-pill-idle';
        }
        const sortEl = el('ai-chat-ref-skills-sort');
        if (sortEl && sortEl.value !== this.state.extraSkillSortMode) {
            sortEl.value = this.state.extraSkillSortMode;
        }
        if (metaEl) {
            metaEl.textContent = `${allSkills.length} available • ${getNotebookSortMetaLabel(this.state.extraSkillSortMode)}`;
        }
        if (clearBtn) {
            clearBtn.disabled = selectedItems.length === 0;
        }

        if (allSkills.length === 0 && selectedItems.length === 0) {
            listEl.innerHTML = '<div class="ai-chat-empty-hint">No skills available. Click <strong>+</strong> above to create a custom skill YAML.</div>';
            return;
        }

        const renderRow = (skill, isSelected) => {
            const isMissing = Boolean(skill.missingSkill);
            const tokens = isMissing ? 0 : estimateTokens(`${skill.name}\n${skill.description}\n${skill.instructions}`);
            const hasConflict = !isMissing && isSelected && this.hasPatchConflict(skill);
            const unmatched = isSelected && Boolean(queryNorm) && !matchesQuery(skill);
            const rowClasses = [
                'ai-chat-ref-row',
                isSelected ? 'is-selected' : '',
                unmatched ? 'is-unmatched-selected' : '',
                isMissing ? 'is-missing' : ''
            ].filter(Boolean).join(' ');
            const badges = [];
            if (!isMissing) {
                badges.push(`<span class="ai-chat-ref-mini-pill is-token" data-tooltip="Estimated prompt token cost">~${tokens} tok</span>`);
            }
            if (hasConflict) {
                badges.push('<span class="ai-chat-ref-mini-pill is-stale" data-tooltip="Potential output format conflict with active Git Patch mode">Patch conflict</span>');
            }
            if (isMissing) {
                badges.push('<span class="ai-chat-ref-mini-pill is-missing" data-tooltip="Skill YAML file not found in skillsConfigDir">Missing YAML</span>');
            }
            if (isSelected && !isMissing) {
                const ledger = this.state.sessionLedger?.sessionUrl === this.state.activeSession?.sessionUrl
                    ? this.state.sessionLedger?.skills?.[skill.id] : null;
                const reattach = this.state.reattachedSkillIds.has(skill.id) || (ledger && ticked.has(skill.id));
                const changed = ledger && skill.modifiedAt && ledger.modifiedAt !== skill.modifiedAt;
                const always = this.state.attachPolicy === 'always' || Boolean(el('ai-chat-new-session')?.checked)
                    || ticked.has(skill.id);
                const label = reattach ? 'Will re-attach' : always ? 'Will attach' : changed ? 'Pending (Changed)' : ledger ? `Attached (T${ledger.turn})` : 'Pending';
                const cls = reattach || always ? 'is-will-attach' : ledger && !changed ? 'is-attached' : 'is-pending';
                badges.push(`<span class="ai-chat-ref-mini-pill ${cls}" data-tooltip="The latest skill content is used when attached">${escapeHtml(label)}</span>`);
            }
            const metaParts = [skill.description || skill.id];
            if (!isMissing) {
                const createdMs = parseNotebookDateMs(skill.createdAt);
                const modifiedMs = parseNotebookDateMs(skill.modifiedAt);
                const createdDateStr = createdMs !== null ? new Date(createdMs).toISOString().slice(0, 10) : '';
                const modifiedDateStr = modifiedMs !== null ? new Date(modifiedMs).toISOString().slice(0, 10) : '';
                if (createdDateStr) {
                    metaParts.push(`Created ${createdDateStr}`);
                }
                if (modifiedDateStr && (modifiedDateStr !== createdDateStr || this.state.extraSkillSortMode === 'modified-desc' || this.state.extraSkillSortMode === 'modified-asc')) {
                    metaParts.push(`Modified ${modifiedDateStr}`);
                }
            }
            return `
                <div class="${rowClasses}" role="option" aria-selected="${isSelected ? 'true' : 'false'}" data-extra-skill-id="${escapeAttr(skill.id)}">
                    <input type="checkbox" class="ai-chat-ref-row-check" ${isSelected ? 'checked' : ''} tabindex="-1" aria-label="Select ${escapeAttr(skill.name || skill.id)}" />
                    <div class="ai-chat-ref-row-main">
                        <div class="ai-chat-ref-row-top">
                            <span class="ai-chat-ref-row-title" title="${escapeAttr(skill.name || skill.id)}">${escapeHtml(skill.name || skill.id)}</span>
                            <span class="ai-chat-ref-row-badges">${badges.join('')}</span>
                        </div>
                        <div class="ai-chat-ref-row-meta">
                            <span>${escapeHtml(metaParts.join(' • '))}</span>
                        </div>
                    </div>
                    <div class="ai-chat-ref-row-actions">
                        ${isSelected && !isMissing && !ticked.has(skill.id) ? `<button type="button" class="ai-chat-ref-icon-btn" data-reattach-skill-id="${escapeAttr(skill.id)}" title="Re-attach latest skill on next send" aria-label="Re-attach ${escapeAttr(skill.name || skill.id)}"><span class="codicon codicon-refresh"></span></button>` : ''}
                        ${!isMissing ? `<button type="button" class="ai-chat-ref-icon-btn" data-peek-skill-id="${escapeAttr(skill.id)}" title="Peek / Edit Extra Skill"><span class="codicon codicon-eye"></span></button>` : ''}
                        ${isSelected ? `<button type="button" class="ai-chat-ref-icon-btn" data-remove-skill-id="${escapeAttr(skill.id)}" title="Remove skill reference" aria-label="Remove ${escapeAttr(skill.name || skill.id)}"><span class="codicon codicon-close"></span></button>` : ''}
                        ${!isMissing && skill.isExtra
                            ? `<button type="button" class="ai-chat-ref-icon-btn is-danger" data-delete-skill-id="${escapeAttr(skill.id)}" title="Delete Extra Skill YAML"><span class="codicon codicon-trash"></span></button>`
                            : ''}
                        ${referenceCopyButtonHtml('skill', skill.name || skill.id)}
                    </div>
                </div>
            `;
        };

        const htmlParts = [];
        if (selectedItems.length > 0) {
            htmlParts.push(...selectedItems.map((s) => renderRow(s, true)));
            htmlParts.push(`<div class="ai-chat-ref-divider">Selected (${selectedItems.length}) above</div>`);
        }
        if (unselectedItems.length > 0) {
            htmlParts.push(...unselectedItems.map((s) => renderRow(s, false)));
        } else if (queryNorm) {
            htmlParts.push('<div class="ai-chat-empty-hint">No other extra skills match your filter.</div>');
        }
        listEl.innerHTML = htmlParts.join('');
        bindReferenceCopyButtons(listEl);
        listEl.querySelectorAll('[data-reattach-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.state.reattachedSkillIds.add(btn.dataset.reattachSkillId);
                this.render();
                this.onSelectionChanged?.();
            });
        });
        listEl.querySelectorAll('.ai-chat-ref-row').forEach((row) => {
            row.addEventListener('click', (e) => {
                if (e.target.closest('.ai-chat-ref-row-actions')) return;
                this.toggleSelection(row.dataset.extraSkillId);
            });
        });
        listEl.querySelectorAll('[data-peek-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.onOpenSkillModal?.(btn.dataset.peekSkillId);
            });
        });
        listEl.querySelectorAll('[data-delete-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                bridge.postMessage('aiChatDeleteExtraSkill', { skillId: btn.dataset.deleteSkillId });
            });
        });
        listEl.querySelectorAll('[data-remove-skill-id]').forEach((btn) => {
            btn.addEventListener('click', (e) => {
                e.preventDefault();
                e.stopPropagation();
                this.toggleSelection(btn.dataset.removeSkillId);
            });
        });
    }
}
