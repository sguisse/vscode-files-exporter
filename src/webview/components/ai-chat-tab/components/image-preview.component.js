import { escapeAttr } from '../../../js/core/dom-safe.js';
import { bridge } from '../../../js/core/vscode.bridge.js';

export function imageReferenceIcon(file, missing) {
    if (missing) return '<span class="codicon codicon-warning" aria-hidden="true"></span>';
    if (file.source !== 'clipboard') return '<span class="codicon codicon-file" aria-hidden="true"></span>';
    return `<button type="button" class="ai-chat-image-preview-trigger" data-image-preview="${escapeAttr(file.path)}" aria-label="Preview ${escapeAttr(file.label)}"><span class="codicon codicon-file-media" aria-hidden="true"></span></button>`;
}

export function handleClipboardImagePreview(message) {
    const popup = document.getElementById('ai-chat-image-preview');
    if (!popup?.matches(':popover-open') || popup.dataset.path !== message.path) return;
    const image = popup.querySelector('img');
    const status = popup.querySelector('[data-preview-status]');
    if (typeof message.dataUrl !== 'string' || !message.dataUrl.startsWith('data:image/png;base64,')) {
        image.hidden = true;
        status.hidden = false;
        status.textContent = `Image preview unavailable: ${message.error || 'Invalid image data.'}`;
        return;
    }
    image.src = message.dataUrl;
}

export function initImagePreviews(container) {
    if (!container) return;
    let popup = document.getElementById('ai-chat-image-preview');
    if (!popup) {
        popup = document.createElement('div');
        popup.id = 'ai-chat-image-preview';
        popup.setAttribute('popover', 'manual');
        const status = document.createElement('span');
        status.dataset.previewStatus = '1';
        status.setAttribute('aria-live', 'polite');
        popup.appendChild(status);
        const image = document.createElement('img');
        image.alt = 'Image preview unavailable';
        popup.appendChild(image);
        document.body.appendChild(popup);
    }
    const position = (trigger) => {
        const rect = trigger.getBoundingClientRect();
        const width = popup.offsetWidth;
        const height = popup.offsetHeight;
        popup.style.left = `${Math.max(4, Math.min(rect.left, window.innerWidth - width - 4))}px`;
        popup.style.top = `${Math.max(4, rect.top >= height + 4 ? rect.top - height - 4 : Math.min(rect.bottom + 4, window.innerHeight - height - 4))}px`;
    };
    const show = (trigger) => {
        const image = popup.querySelector('img');
        const status = popup.querySelector('[data-preview-status]');
        popup.dataset.path = trigger.dataset.imagePreview;
        image.hidden = true;
        image.removeAttribute('src');
        status.hidden = false;
        status.textContent = 'Loading image preview...';
        image.onload = () => {
            image.hidden = false;
            status.hidden = true;
            if (popup.matches(':popover-open')) position(trigger);
        };
        image.onerror = () => {
            image.hidden = true;
            status.hidden = false;
            status.textContent = 'Image preview unavailable: the image could not be decoded.';
            if (popup.matches(':popover-open')) position(trigger);
        };
        if (!popup.matches(':popover-open')) popup.showPopover();
        position(trigger);
        bridge.postMessage('aiChatReadClipboardImage', { path: popup.dataset.path });
    };
    const hide = () => {
        if (popup.matches(':popover-open')) popup.hidePopover();
        popup.dataset.path = '';
        popup.querySelector('img').removeAttribute('src');
    };
    const getTrigger = (target) => {
        if (!(target instanceof Element)) return null;
        const button = target.closest('button');
        if (button && !button.matches('[data-image-preview]')) return null;
        return target.closest('[data-image-preview]')
            || target.closest('.ai-chat-ref-chip, .ai-chat-ref-row')?.querySelector('[data-image-preview]');
    };
    container.addEventListener('pointerover', (event) => {
        const trigger = getTrigger(event.target);
        if (trigger && trigger !== getTrigger(event.relatedTarget)) show(trigger);
    });
    container.addEventListener('pointerout', (event) => {
        const trigger = getTrigger(event.target);
        if (trigger && trigger !== getTrigger(event.relatedTarget) && document.activeElement !== trigger) hide();
    });
    container.addEventListener('focusin', (event) => {
        const trigger = event.target.closest('[data-image-preview]');
        if (trigger) show(trigger);
    });
    container.addEventListener('focusout', (event) => {
        if (event.target.closest('[data-image-preview]')) hide();
    });
}
