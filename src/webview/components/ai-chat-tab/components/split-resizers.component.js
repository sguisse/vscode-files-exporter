import { el } from '../ai-chat-state.js';

export function initSplitPane() {
    const resizer = el('ai-chat-split-resizer');
    const left = el('ai-chat-split-left');
    const container = resizer?.parentElement;
    if (!resizer || !left || !container) {
        return;
    }

    let dragging = false;
    resizer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        resizer.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    resizer.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const rect = container.getBoundingClientRect();
        if (rect.width <= 0) return;
        const pct = ((e.clientX - rect.left) / rect.width) * 100;
        const clamped = Math.max(25, Math.min(75, pct));
        left.style.width = `${clamped.toFixed(1)}%`;
    });
    const stopDrag = () => {
        dragging = false;
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
}

export function initResultVerticalSplit() {
    const resizer = el('ai-chat-result-resizer');
    const footer = el('ai-chat-commit-footer');
    const rightPane = el('ai-chat-split-right');
    if (!resizer || !footer || !rightPane) {
        return;
    }

    let dragging = false;
    resizer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        resizer.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    resizer.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const paneRect = rightPane.getBoundingClientRect();
        if (paneRect.height <= 0) return;
        const desiredFooterHeight = paneRect.bottom - e.clientY;
        const minFooter = 92;
        const maxFooter = Math.max(minFooter, paneRect.height - 200);
        const clamped = Math.max(minFooter, Math.min(maxFooter, desiredFooterHeight));
        footer.style.flex = `0 0 ${Math.round(clamped)}px`;
    });
    const stopDrag = () => {
        dragging = false;
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
}

export function initHistoryVerticalSplit() {
    const resizer = el('ai-chat-history-resizer');
    const panel = el('ai-chat-history-panel');
    const stage = panel?.parentElement;
    if (!resizer || !panel || !stage) {
        return;
    }

    let dragging = false;
    resizer.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        dragging = true;
        resizer.setPointerCapture(e.pointerId);
        e.preventDefault();
    });
    resizer.addEventListener('pointermove', (e) => {
        if (!dragging) return;
        const panelRect = panel.getBoundingClientRect();
        const stageRect = stage.getBoundingClientRect();
        const minHeight = 200;
        const maxHeight = Math.max(minHeight, stageRect.height - 8);
        const desiredHeight = e.clientY - panelRect.top;
        const clamped = Math.max(minHeight, Math.min(maxHeight, desiredHeight));
        panel.style.maxHeight = 'calc(100% - 8px)';
        panel.style.height = `${Math.round(clamped)}px`;
    });
    const stopDrag = () => {
        dragging = false;
    };
    resizer.addEventListener('pointerup', stopDrag);
    resizer.addEventListener('pointercancel', stopDrag);
}
