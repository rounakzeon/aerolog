import { escapeHtml } from '../utils/flightMath';

export interface AutocompleteOption {
  value: string;
  label: string;
  sublabel?: string;
}

export function attachAutocomplete(
  inputEl: HTMLInputElement,
  getOptions: (query: string) => AutocompleteOption[],
  onSelect?: (opt: AutocompleteOption) => void
): void {
  const wrapper = inputEl.parentElement;
  if (!wrapper) return;
  wrapper.classList.add('relative');

  const listId = `${inputEl.id}_listbox`;
  const listEl = document.createElement('ul');
  listEl.id = listId;
  listEl.setAttribute('role', 'listbox');
  listEl.className =
    'hidden absolute left-0 right-0 top-full z-40 mt-1 max-h-52 overflow-y-auto rounded-xl border border-slate-700 bg-slate-950/95 p-1 shadow-2xl backdrop-blur-xl scrollbar-thin';
  wrapper.appendChild(listEl);

  inputEl.setAttribute('role', 'combobox');
  inputEl.setAttribute('aria-autocomplete', 'list');
  inputEl.setAttribute('aria-expanded', 'false');
  inputEl.setAttribute('aria-controls', listId);

  let currentOptions: AutocompleteOption[] = [];
  let activeIndex = -1;

  const close = () => {
    listEl.classList.add('hidden');
    inputEl.setAttribute('aria-expanded', 'false');
    activeIndex = -1;
  };

  const selectOption = (opt: AutocompleteOption) => {
    inputEl.value = opt.value;
    close();
    inputEl.dispatchEvent(new Event('change', { bubbles: true }));
    if (onSelect) onSelect(opt);
  };

  const render = () => {
    currentOptions = getOptions(inputEl.value);
    if (currentOptions.length === 0) {
      close();
      return;
    }
    activeIndex = -1;
    listEl.innerHTML = currentOptions
      .map(
        (opt, i) => `
      <li role="option" data-ac-idx="${i}" aria-selected="false" class="cursor-pointer rounded-lg px-2.5 py-2 text-xs text-slate-200 hover:bg-sky-500/20 hover:text-white flex items-center justify-between gap-2">
        <span class="font-semibold truncate">${escapeHtml(opt.label)}</span>
        ${opt.sublabel ? `<span class="shrink-0 text-[10px] text-slate-400 font-mono-code">${escapeHtml(opt.sublabel)}</span>` : ''}
      </li>`
      )
      .join('');
    listEl.classList.remove('hidden');
    inputEl.setAttribute('aria-expanded', 'true');
  };

  const highlight = (idx: number) => {
    const items = listEl.querySelectorAll<HTMLLIElement>('li[role="option"]');
    items.forEach((li, i) => {
      const sel = i === idx;
      li.setAttribute('aria-selected', sel ? 'true' : 'false');
      li.classList.toggle('bg-sky-500/25', sel);
      li.classList.toggle('text-white', sel);
      if (sel) li.scrollIntoView({ block: 'nearest' });
    });
  };

  inputEl.addEventListener('focus', render);
  inputEl.addEventListener('input', render);

  inputEl.addEventListener('keydown', (e) => {
    if (listEl.classList.contains('hidden')) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIndex = Math.min(currentOptions.length - 1, activeIndex + 1);
      highlight(activeIndex);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIndex = Math.max(0, activeIndex - 1);
      highlight(activeIndex);
    } else if (e.key === 'Enter' && activeIndex >= 0 && currentOptions[activeIndex]) {
      e.preventDefault();
      selectOption(currentOptions[activeIndex]);
    } else if (e.key === 'Escape') {
      close();
    }
  });

  listEl.addEventListener('mousedown', (e) => {
    // Prevent input blur before click registers
    e.preventDefault();
  });

  listEl.addEventListener('click', (e) => {
    const li = (e.target as HTMLElement).closest('li[data-ac-idx]');
    if (!li) return;
    const idx = parseInt(li.getAttribute('data-ac-idx') || '-1', 10);
    if (idx >= 0 && currentOptions[idx]) {
      selectOption(currentOptions[idx]);
    }
  });

  inputEl.addEventListener('blur', () => {
    window.setTimeout(close, 140);
  });
}
