import React, { useEffect } from 'react';
import { createPortal } from 'react-dom';
import type { ImageFolder } from '../../data/db';
import { AvatarIcon } from './AvatarIcon';
import { TooltipManager } from '../../utils/Common';

export interface IconSelectOption {
  value: string;
  // Display text when `value` is an id.
  label?: string;
  // Icon name, when it isn't `value`.
  icon?: string;
  disabled?: boolean;
  disabledTooltip?: string;
}

interface IconOptionPopupProps {
  options: IconSelectOption[];
  /** The selected option's value. */
  value?: string;
  iconFolder: ImageFolder;
  iconShape: 'circle' | 'rect';
  activeIndex: number;
  onActiveChange: (index: number) => void;
  onSelect: (index: number) => void;
  popupRef: React.RefObject<HTMLDivElement | null>;
  style: React.CSSProperties;
  /** Above the options. */
  children?: React.ReactNode;
}

/** Icon option list, portaled to <body>. */
export const IconOptionPopup: React.FC<IconOptionPopupProps> = ({
  options, value, iconFolder, iconShape, activeIndex, onActiveChange, onSelect, popupRef, style, children
}) => {
  // Keep the active option in view.
  useEffect(() => {
    popupRef.current?.querySelector('.icon-select-option.is-active')?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, popupRef]);

  return createPortal(
    <div className="icon-select-popup" ref={popupRef} style={style}>
      {children}
      {options.map((opt, i) => (
        <div
          key={opt.value}
          className={`icon-select-option ${opt.value === value ? 'is-selected' : ''} ${i === activeIndex ? 'is-active' : ''} ${opt.disabled ? 'is-disabled' : ''}`}
          onMouseEnter={e => {
            onActiveChange(i);
            if (opt.disabled && opt.disabledTooltip) TooltipManager.show(e.currentTarget, opt.disabledTooltip);
          }}
          onMouseLeave={() => TooltipManager.hide()}
          onMouseDown={e => e.preventDefault()}
          onClick={() => onSelect(i)}
        >
          <AvatarIcon name={opt.icon ?? opt.value} folder={iconFolder} className={iconShape === 'rect' ? 'avatar-sm avatar-rect' : 'avatar-sm'} />
          <span className="icon-select-option-label">{opt.label ?? opt.value}</span>
        </div>
      ))}
    </div>,
    document.body
  );
};
