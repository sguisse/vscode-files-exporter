import { bridge } from '../../../js/core/vscode.bridge.js';
import { el } from '../ai-chat-state.js';

const TEXTAREA_LABELS = {
    'ai-chat-context-text': 'Context',
    'ai-chat-expected-text': 'Expected prompt',
    'ai-chat-output-text': 'Output contract',
    'ai-chat-commit-message': 'Git Commit Message',
    'ai-chat-quick-message': 'Quick message',
    'ai-chat-skill-description': 'Skill description',
    'ai-chat-skill-instructions': 'Skill instructions',
    'ai-chat-preset-content': 'Preset content'
};

export function initTextareaCopyButtons() {
    const root = el('view-main-ai-chat');
    if (!root) return;

    root.querySelectorAll('textarea').forEach((textarea) => {
        if (textarea.parentElement?.classList.contains('ai-chat-textarea-wrap')) {
            return;
        }
        const wrap = document.createElement('div');
        wrap.className = 'ai-chat-textarea-wrap';
        if (textarea.classList.contains('ai-chat-textarea-expected')) {
            wrap.classList.add('is-grow');
        }
        if (
            textarea.classList.contains('ai-chat-textarea-quick') ||
            textarea.classList.contains('ai-chat-textarea-commit')
        ) {
            wrap.classList.add('is-fill');
        }

        const label = TEXTAREA_LABELS[textarea.id] || 'Textarea content';
        const actions = document.createElement('div');
        actions.className = 'ai-chat-textarea-actions';

        const clearBtn = document.createElement('button');
        clearBtn.type = 'button';
        clearBtn.className = 'ai-chat-textarea-action-btn ai-chat-textarea-clear-btn';
        clearBtn.setAttribute('aria-label', `Clear ${label}`);
        clearBtn.setAttribute('data-tooltip', `Clear ${label}`);

        const clearIcon = document.createElement('span');
        clearIcon.className = 'codicon codicon-trash';
        clearBtn.appendChild(clearIcon);

        clearBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (textarea.disabled || textarea.readOnly) {
                return;
            }
            if (textarea.value) {
                textarea.value = '';
                textarea.dispatchEvent(new Event('input', { bubbles: true }));
            }
            textarea.focus();
        });

        const copyBtn = document.createElement('button');
        copyBtn.type = 'button';
        copyBtn.className = 'ai-chat-textarea-action-btn ai-chat-textarea-copy-btn';
        copyBtn.setAttribute('aria-label', `Copy ${label} to clipboard`);
        copyBtn.setAttribute('data-tooltip', `Copy ${label} to clipboard`);

        const icon = document.createElement('span');
        icon.className = 'codicon codicon-copy';
        copyBtn.appendChild(icon);

        let resetTimer = null;
        copyBtn.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const value = textarea.value || '';
            const currentLabel = textarea.dataset.copyLabel || label;
            bridge.postMessage('aiChatCopyText', { text: value, label: currentLabel });
            if (value.trim()) {
                copyBtn.classList.add('is-copied');
                icon.className = 'codicon codicon-check';
                if (resetTimer) clearTimeout(resetTimer);
                resetTimer = setTimeout(() => {
                    copyBtn.classList.remove('is-copied');
                    icon.className = 'codicon codicon-copy';
                }, 1500);
            }
        });

        textarea.parentNode?.insertBefore(wrap, textarea);
        wrap.appendChild(textarea);
        actions.appendChild(clearBtn);
        actions.appendChild(copyBtn);
        if (textarea.id === 'ai-chat-quick-message') {
            const send = el('btn-ai-chat-quick-send');
            if (send) {
                const separator = document.createElement('span');
                separator.className = 'ai-chat-textarea-separator';
                separator.setAttribute('aria-hidden', 'true');
                actions.prepend(send, separator);
            }
        }
        wrap.appendChild(actions);
    });
}
