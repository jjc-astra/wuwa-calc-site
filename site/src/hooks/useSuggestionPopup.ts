import { useRef, useState } from 'react';
import type React from 'react';
import { computePopupPosition } from '../utils/popupPosition';
import { usePopupDismiss } from './usePopupDismiss';

/** Suggestions under a search input: open state, positioning, keyboard nav. Render a popup with popupProps while showPopup. */
export function useSuggestionPopup(count: number, onSelect: (index: number) => void) {
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [popupPos, setPopupPos] = useState<React.CSSProperties>({});
  const inputRef = useRef<HTMLInputElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  usePopupDismiss(isOpen, () => setIsOpen(false), { popupRef, ignoreScrollFrom: [inputRef] });

  const showPopup = isOpen && count > 0;

  const open = () => {
    setIsOpen(true);
    setActiveIndex(0);
    if (inputRef.current) setPopupPos(computePopupPosition(inputRef.current.getBoundingClientRect(), { maxHeight: 260, gap: 2 }));
  };
  const select = (index: number) => {
    if (index < count) onSelect(index);
    setIsOpen(false);
  };

  // False if the key wasn't used.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>): boolean => {
    if (!showPopup) return false;
    if (e.key === 'Escape') setIsOpen(false);
    else if (e.key === 'ArrowDown') setActiveIndex(i => (i + 1) % count);
    else if (e.key === 'ArrowUp') setActiveIndex(i => (i - 1 + count) % count);
    else if (e.key === 'Enter' || e.key === 'Tab') select(activeIndex);
    else return false;
    e.preventDefault();
    return true;
  };

  return {
    open,
    handleKeyDown,
    inputProps: { ref: inputRef, onFocus: open, onBlur: () => setTimeout(() => setIsOpen(false), 200) },
    showPopup,
    popupProps: { activeIndex, onActiveChange: setActiveIndex, onSelect: select, popupRef, style: popupPos }
  };
}
