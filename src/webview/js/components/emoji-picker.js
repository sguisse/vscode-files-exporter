import { bridge } from '../core/vscode.bridge.js';
import { categories } from './emoji-data.js';

const normalize = text => text.toLowerCase().normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').replace(/œ/g, 'oe').replace(/[_-]/g, ' ');

const emojis = categories.flatMap((category, index) => category.entries.map(([emoji, en, fr, keywords]) => ({
    emoji, en, fr, category: index, search: normalize(`${en} ${fr} ${keywords} ${category.name}`)
})));

export function searchEmojis(query, category = -1) {
    const words = normalize(query).trim().split(/\s+/).filter(Boolean);
    return emojis.filter(entry => (category === -1 || entry.category === category)
        && words.every(word => entry.search.includes(word) || entry.emoji === word));
}

export function getEmojiTrigger(field) {
    if (!field || field.disabled || field.readOnly || field.matches(':disabled')
        || !field.matches('textarea, input:is([type="text"], [type="search"], [type="url"], [type="tel"], :not([type]))')
        || field.selectionStart === null || field.selectionStart !== field.selectionEnd) return null;
    const end = field.selectionStart;
    const match = field.value.slice(0, end).match(/::([\p{L}\p{N}_ -]*)$/u);
    return match ? { start: end - match[0].length, end, query: match[1] } : null;
}

export const EmojiPicker = {
    init() {
        let currentDialog = null;
        const onInput = event => {
            if (event.isComposing || currentDialog) return;
            // FAST text fields expose the actual selection only on their shadow input.
            const field = event.composedPath().find(node => node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement);
            const trigger = getEmojiTrigger(field);
            const host = event.composedPath().find(node => node.matches?.('vscode-text-field, vscode-text-area'));
            if (!trigger || host?.disabled || host?.readOnly || host?.hasAttribute('readonly')) return;

            const dialog = document.createElement('dialog');
            currentDialog = dialog;
            dialog.className = 'vfe-modal emoji-picker';
            dialog.setAttribute('aria-labelledby', 'emoji-picker-title');
            const create = (tag, className, text) => {
                const element = document.createElement(tag);
                element.className = className;
                if (text) element.textContent = text;
                return element;
            };
            const header = create('div', 'emoji-picker-header');
            const title = create('h2', '', 'Emoji');
            title.id = 'emoji-picker-title';
            const close = create('button', 'emoji-picker-close', '×');
            close.type = 'button';
            close.setAttribute('aria-label', 'Close / Fermer');
            header.append(title, close);
            const search = create('input', 'emoji-picker-search');
            search.type = 'search';
            search.placeholder = 'Search / Rechercher…';
            search.setAttribute('aria-label', 'Emoji name in English or French / Nom en français ou anglais');
            search.setAttribute('aria-controls', 'emoji-picker-results');
            search.autocomplete = 'off';
            search.spellcheck = false;
            search.value = trigger.query;
            const filters = create('div', 'emoji-picker-categories');
            filters.setAttribute('role', 'group');
            filters.setAttribute('aria-label', 'Categories / Catégories');
            const results = create('div', 'emoji-picker-results');
            results.id = 'emoji-picker-results';
            results.setAttribute('aria-label', 'Emojis');
            const preview = create('div', 'emoji-picker-preview', 'Choose an emoji / Choisir un emoji');
            const status = create('div', 'emoji-picker-status');
            status.setAttribute('role', 'status');
            const help = create('div', 'emoji-picker-help', '↑ ↓ ← → · Enter: insert & copy / insérer et copier · Esc: close / fermer');
            dialog.append(header, search, filters, results, preview, status, help);
            document.body.append(dialog);
            let selectedCategory = -1;
            let buttons = [];
            let activeIndex = 0;
            let busy = false;

            const describe = entry => { preview.textContent = `${entry.emoji}  ${entry.en} / ${entry.fr}`; };
            const focusResult = index => {
                if (!buttons.length) return;
                buttons[activeIndex].tabIndex = -1;
                activeIndex = ((index % buttons.length) + buttons.length) % buttons.length;
                buttons[activeIndex].tabIndex = 0;
                buttons[activeIndex].focus();
                buttons[activeIndex].scrollIntoView({ block: 'nearest' });
            };
            const choose = async entry => {
                if (busy) return;
                busy = true;
                dialog.setAttribute('aria-busy', 'true');
                try {
                    await navigator.clipboard.writeText(entry.emoji);
                    if (!field.isConnected || field.value.slice(trigger.start, trigger.end) !== `::${trigger.query}`) {
                        throw new Error('The original field changed. Emoji copied; select the destination and paste it.');
                    }
                    field.setRangeText(entry.emoji, trigger.start, trigger.end, 'end');
                    if (host) host.value = field.value;
                    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
                    field.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
                    dialog.close();
                } catch (error) {
                    status.textContent = `Unable to insert & copy / Impossible d’insérer et copier : ${error.message}`;
                    bridge.postMessage('showNotification', { type: 'error', text: status.textContent });
                } finally {
                    busy = false;
                    dialog.removeAttribute('aria-busy');
                }
            };
            const render = () => {
                results.replaceChildren();
                buttons = [];
                activeIndex = 0;
                const matches = searchEmojis(search.value, selectedCategory);
                categories.forEach((category, index) => {
                    const entries = matches.filter(entry => entry.category === index);
                    if (!entries.length) return;
                    const section = create('section', 'emoji-picker-section');
                    section.append(create('h3', '', `${category.icon}  ${category.name}`));
                    const grid = create('div', 'emoji-picker-grid');
                    entries.forEach(entry => {
                        const button = create('button', 'emoji-picker-emoji', entry.emoji);
                        button.type = 'button';
                        button.title = `${entry.en} / ${entry.fr}`;
                        button.setAttribute('aria-label', button.title);
                        button.tabIndex = buttons.length ? -1 : 0;
                        button.addEventListener('focus', () => {
                            buttons[activeIndex].tabIndex = -1;
                            activeIndex = buttons.indexOf(button);
                            button.tabIndex = 0;
                            describe(entry);
                        });
                        button.addEventListener('pointerenter', () => describe(entry));
                        button.addEventListener('click', () => choose(entry));
                        buttons.push(button);
                        grid.append(button);
                    });
                    section.append(grid);
                    results.append(section);
                });
                if (!matches.length) {
                    results.append(create('p', 'emoji-picker-empty', 'No emoji found. Try another word.\nAucun emoji trouvé. Essayez un autre mot.'));
                }
                status.textContent = `${matches.length} emoji${matches.length === 1 ? '' : 's'}`;
                preview.textContent = 'Choose an emoji / Choisir un emoji';
                results.scrollTop = 0;
            };
            [{ icon: '⌘', name: 'All / Tout' }, ...categories].forEach((category, index) => {
                const button = create('button', 'emoji-picker-category', category.icon);
                button.type = 'button';
                button.title = category.name;
                button.setAttribute('aria-label', category.name);
                button.setAttribute('aria-pressed', String(index === 0));
                button.addEventListener('click', () => {
                    selectedCategory = index - 1;
                    [...filters.children].forEach(child => child.setAttribute('aria-pressed', String(child === button)));
                    render();
                });
                filters.append(button);
            });
            search.addEventListener('input', render);
            dialog.addEventListener('keydown', event => {
                // Do not let the parent form treat picker keys as form shortcuts.
                event.stopPropagation();
                if (event.isComposing) return;
                if (event.key === 'Escape') {
                    event.preventDefault();
                    if (!busy) dialog.close();
                } else if (event.key === 'Enter' && event.target === search) {
                    event.preventDefault();
                    buttons[0]?.click();
                } else if (['ArrowDown', 'ArrowUp'].includes(event.key) && event.target === search) {
                    event.preventDefault();
                    focusResult(event.key === 'ArrowDown' ? 0 : buttons.length - 1);
                } else if (buttons.includes(event.target)) {
                    const grid = event.target.parentElement;
                    const columns = getComputedStyle(grid).gridTemplateColumns.split(' ').length;
                    const steps = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
                    if (Object.hasOwn(steps, event.key)) {
                        event.preventDefault();
                        focusResult(activeIndex + steps[event.key]);
                    } else if (event.key === 'Home' || event.key === 'End') {
                        event.preventDefault();
                        focusResult(event.key === 'Home' ? 0 : buttons.length - 1);
                    }
                }
            });
            close.addEventListener('click', () => { if (!busy) dialog.close(); });
            dialog.addEventListener('cancel', event => { if (busy) event.preventDefault(); });
            dialog.addEventListener('click', event => {
                const rect = dialog.getBoundingClientRect();
                if (!busy && event.target === dialog && (event.clientX < rect.left || event.clientX > rect.right
                    || event.clientY < rect.top || event.clientY > rect.bottom)) dialog.close();
            });
            dialog.addEventListener('close', () => {
                dialog.remove();
                currentDialog = null;
                if (field.isConnected) field.focus();
            }, { once: true });
            render();
            dialog.showModal();
            search.focus();
            search.setSelectionRange(search.value.length, search.value.length);
        };
        document.addEventListener('input', onInput);
        document.addEventListener('compositionend', onInput);
    }
};
