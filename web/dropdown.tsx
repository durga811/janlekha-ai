import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, ChevronDown } from 'lucide-react';

type Option = { value: string; label: string; lang?: string };
type Props = {
  id?: string;
  label: string;
  options: readonly Option[];
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  placeholder?: string;
  editable?: boolean;
  maxLength?: number;
};

export function Dropdown({ id, label, options, value, onChange, disabled, placeholder, editable, maxLength }: Props) {
  const generatedId = useId();
  const listId = generatedId + '-options';
  const root = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const search = useRef({ text: '', time: 0 });
  const [expanded, setExpanded] = useState(false);
  const [highlight, setHighlight] = useState(-1);
  const selected = options.find(option => option.value === value);
  const visible = editable ? options.filter(option => option.label.toLowerCase().includes(value.trim().toLowerCase())) : options;
  const open = expanded && !disabled && visible.length > 0;
  const activeId = open && visible[highlight] ? listId + '-' + highlight : undefined;

  useEffect(() => {
    if (!open) return;
    function dismiss(event: PointerEvent) {
      if (!root.current?.contains(event.target as Node)) setExpanded(false);
    }
    document.addEventListener('pointerdown', dismiss);
    return () => document.removeEventListener('pointerdown', dismiss);
  }, [open]);
  useEffect(() => {
    const menu = list.current;
    const item = activeId && document.getElementById(activeId);
    if (!menu || !item) return;
    const container = menu.getBoundingClientRect();
    const option = item.getBoundingClientRect();
    if (option.top < container.top) menu.scrollTop += option.top - container.top;
    else if (option.bottom > container.bottom) menu.scrollTop += option.bottom - container.bottom;
  }, [activeId]);

  function toggle() {
    if (!open) setHighlight(visible.findIndex(option => option.value === value));
    setExpanded(!open);
  }
  function choose(option: Option) {
    if (disabled) return;
    onChange(option.value);
    setExpanded(false);
  }
  function navigate(event: KeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing) return;
    const { key } = event;
    if (key === 'Escape' && open) {
      event.preventDefault();
      setExpanded(false);
    } else if (open && ((key === 'Enter' && visible[highlight]) || (!editable && key === ' '))) {
      event.preventDefault();
      if (visible[highlight]) choose(visible[highlight]);
      else setExpanded(false);
    } else if ((key === 'ArrowDown' || key === 'ArrowUp') && visible.length) {
      event.preventDefault();
      const step = key === 'ArrowDown' ? 1 : -1;
      const next = !open || highlight < 0 ? (step > 0 ? 0 : visible.length - 1) : highlight + step;
      setExpanded(true);
      setHighlight(Math.min(visible.length - 1, Math.max(0, next)));
    } else if (open && !editable && (key === 'Home' || key === 'End')) {
      event.preventDefault();
      setHighlight(key === 'Home' ? 0 : visible.length - 1);
    } else if (!editable && key.length === 1 && key !== ' ' && !event.ctrlKey && !event.metaKey && !event.altKey) {
      const now = Date.now();
      const text = (now - search.current.time < 600 ? search.current.text : '') + key.toLowerCase();
      search.current = { text, time: now };
      const next = visible.findIndex(option => option.label.toLowerCase().startsWith(text));
      if (next >= 0) { setExpanded(true); setHighlight(next); }
    }
  }
  const control = {
    id: id ?? generatedId, disabled, role: 'combobox', 'aria-label': label, 'aria-expanded': open,
    'aria-controls': open ? listId : undefined, 'aria-activedescendant': activeId, onKeyDown: navigate,
  };
  return <div ref={root} className="dropdown" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setExpanded(false);
  }}>
    {editable ? <input {...control} type="text" aria-autocomplete="list" autoComplete="off" value={value} placeholder={placeholder}
      maxLength={maxLength} onClick={() => { if (!open) setHighlight(-1); setExpanded(true); }}
      onChange={event => { onChange(event.target.value); setHighlight(-1); setExpanded(true); }} /> :
      <button {...control} type="button" className="dropdown-trigger" onClick={toggle}>
        <span lang={selected?.lang}>{selected?.label ?? placeholder}</span><ChevronDown size={17} aria-hidden="true" />
      </button>}
    {open && <ul id={listId} ref={list} role="listbox" className="dropdown-options" aria-label={label}>
      {visible.map((option, index) => <li id={listId + '-' + index} key={option.value} role="option"
        aria-selected={index === highlight} data-current={value === option.value || undefined}
        onMouseDown={event => event.preventDefault()} onClick={() => choose(option)}>
        <span lang={option.lang}>{option.label}</span>
        {value === option.value && <Check size={16} aria-hidden="true" />}
      </li>)}
    </ul>}
  </div>;
}
