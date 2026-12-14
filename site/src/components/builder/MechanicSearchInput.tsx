import React, { useMemo } from 'react';
import { useSuggestionPopup } from '../../hooks/useSuggestionPopup';
import { AutocompletePopup } from '../common/AutocompletePopup';
import { CloseIcon } from '../common/icons';
import { SEARCH_GROUPS, termMatches, type SearchTerm } from './mechanicSearch';

const MAX_SUGGESTIONS = 50;

interface MechanicSearchInputProps {
  value: string;
  onChange: (value: string) => void;
  /** Every term of the open entity's nodes. */
  terms: SearchTerm[];
}

/** The open entity's node filter, suggesting the terms its nodes are found by. */
export const MechanicSearchInput: React.FC<MechanicSearchInputProps> = ({ value, onChange, terms }) => {
  // Matching labels, unique per group, in group order.
  const suggestions = useMemo(() => {
    if (!value.trim()) return [];
    const labelsByGroup = new Map<string, Set<string>>();
    terms.forEach(t => {
      if (!termMatches(t.label, value)) return;
      if (!labelsByGroup.has(t.group)) labelsByGroup.set(t.group, new Set());
      labelsByGroup.get(t.group)!.add(t.label);
    });
    return SEARCH_GROUPS.flatMap(group => [...(labelsByGroup.get(group) ?? [])].sort().map(label => ({ group, label })))
      .slice(0, MAX_SUGGESTIONS);
  }, [terms, value]);
  // Nothing to complete once the value is exactly the only suggestion.
  const exact = suggestions.length > 0 && suggestions.every(s => s.label.toLowerCase() === value.trim().toLowerCase());

  const groups = exact ? [] : SEARCH_GROUPS.map(group => ({ group, items: suggestions.filter(s => s.group === group) }))
    .filter(g => g.items.length > 0);
  // Popup order.
  const ordered = groups.flatMap(g => g.items);

  const { open, handleKeyDown, inputProps, showPopup, popupProps } = useSuggestionPopup(ordered.length, index => onChange(ordered[index].label));

  return (
    <div className="mechanic-search">
      <input
        {...inputProps}
        type="text"
        spellCheck={false}
        className="form-input mechanic-search-input"
        placeholder="Search mechanics, effects, tags, inputs, flags, resources..."
        value={value}
        onChange={e => {
          onChange(e.target.value);
          open();
        }}
        onKeyDown={e => { if (!handleKeyDown(e) && e.key === 'Escape') onChange(''); }}
      />
      {value && (
        <button type="button" className="base-btn icon-btn icon-btn-sm mechanic-search-clear" aria-label="Clear search" onClick={() => onChange('')}>
          <CloseIcon size={12} />
        </button>
      )}
      {showPopup && <AutocompletePopup groups={groups} {...popupProps} />}
    </div>
  );
};
