import React, { useMemo, useState } from 'react';
import { useSuggestionPopup } from '../../hooks/useSuggestionPopup';
import { AvatarIcon } from '../common/AvatarIcon';
import { IconOptionPopup } from '../common/IconOptionPopup';
import { DataLoader } from '../../utils/DataLoader';
import { charThemeVars } from '../../utils/Common';
import { IMAGE_FOLDERS } from '../../data/db';
import { ROLE_LABELS } from '../../data/rankingRoles';
import { matchesTags } from '../../store/useRankingsStore';
import type { RankingEntry, RankingSearchTag } from '../../store/useRankingsStore';
import { Dropdown } from '../common/Dropdown';

interface RankingTagSearchProps {
  entries: RankingEntry[];
  tags: RankingSearchTag[];
  onChange: (tags: RankingSearchTag[]) => void;
}

const ANY_ROLE = 'any';

// The roles a tagged character fills in teams that fit the other tags, plus the one picked.
function rolesOf({ character, slot }: RankingSearchTag, entries: RankingEntry[], tags: RankingSearchTag[]): number[] {
  const others = tags.filter(tag => tag.character !== character);
  const fitting = entries.filter(entry => matchesTags(entry, others));
  return ROLE_LABELS.map((_, i) => i).filter(i => i === slot || fitting.some(entry => entry.characters[i] === character));
}

/** Character search: picks become tags, and teams must have every one, in the role chosen on it. */
export const RankingTagSearch: React.FC<RankingTagSearchProps> = ({ entries, tags, onChange }) => {
  const [text, setText] = useState('');

  // Only characters that still share a team with every tag.
  const suggestions = useMemo(() => {
    const names = new Set(entries.filter(e => matchesTags(e, tags)).flatMap(e => e.characters));
    const term = text.trim().toLowerCase();
    return DataLoader.charList.filter(name => names.has(name) && !tags.some(tag => tag.character === name) && name.toLowerCase().includes(term));
  }, [entries, tags, text]);

  const { open, handleKeyDown, inputProps, showPopup, popupProps } = useSuggestionPopup(
    suggestions.length,
    index => {
      onChange([...tags, { character: suggestions[index], slot: null }]);
      setText('');
    }
  );

  return (
    <div className="tag-search">
      <input
        {...inputProps}
        type="text"
        spellCheck={false}
        className="rankings-search-input"
        placeholder={tags.length > 0 ? 'Add a teammate...' : 'Search characters...'}
        value={text}
        onClick={open}
        onChange={e => { setText(e.target.value); open(); }}
        onKeyDown={e => {
          if (!handleKeyDown(e) && e.key === 'Backspace' && !text && tags.length > 0) onChange(tags.slice(0, -1));
        }}
      />
      {showPopup && (
        <IconOptionPopup options={suggestions.map(name => ({ value: name }))} iconFolder={IMAGE_FOLDERS.CHARACTERS} iconShape="circle" {...popupProps} />
      )}
      {tags.length > 0 && (
        <div className="tag-search-tags">
          {tags.map(tag => {
            const { character, slot } = tag;
            const roles = rolesOf(tag, entries, tags);
            return (
              <span key={character} className="type-tag" style={charThemeVars(DataLoader.characterDB[character]) as React.CSSProperties}>
                <AvatarIcon name={character} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-sm" />
                {character}
                {(roles.length > 1 || slot !== null) && (
                  <Dropdown
                    className="tag-search-role"
                    value={slot === null ? ANY_ROLE : String(slot)}
                    options={[{ value: ANY_ROLE, label: 'Any role' }, ...roles.map(i => ({ value: String(i), label: ROLE_LABELS[i] }))]}
                    onChange={role => onChange(tags.map(t => (t === tag ? { character, slot: role === ANY_ROLE ? null : Number(role) } : t)))}
                  />
                )}
                <button type="button" className="type-tag-remove" aria-label={`Remove ${character}`} onClick={() => onChange(tags.filter(t => t !== tag))}>×</button>
              </span>
            );
          })}
          {tags.length > 1 && <button type="button" className="tag-search-clear" onClick={() => onChange([])}>Clear</button>}
        </div>
      )}
    </div>
  );
};
