import React from 'react';

export interface ChromeTabDef {
  id: string;
  label: string;
}

interface ChromeTabsProps {
  tabs: ChromeTabDef[];
  activeId: string;
  onSelect: (id: string) => void;
  // Right end of the strip.
  trailing?: React.ReactNode;
}

/** Browser-style tab strip. */
export const ChromeTabs: React.FC<ChromeTabsProps> = ({ tabs, activeId, onSelect, trailing }) => (
  <div className="chrome-tabs" role="tablist">
    {tabs.map(tab => (
      <button
        key={tab.id}
        type="button"
        role="tab"
        aria-selected={tab.id === activeId}
        className={`chrome-tab ${tab.id === activeId ? 'is-active' : ''}`}
        onClick={() => onSelect(tab.id)}
      >
        <span>{tab.label}</span>
      </button>
    ))}
    {trailing && <div className="chrome-tabs-trailing">{trailing}</div>}
  </div>
);
