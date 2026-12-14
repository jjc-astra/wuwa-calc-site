import React, { useMemo, useState } from 'react';
import { useSuggestionPopup } from '../../hooks/useSuggestionPopup';
import { AvatarIcon } from '../common/AvatarIcon';
import { IconOptionPopup } from '../common/IconOptionPopup';
import { DataLoader } from '../../utils/DataLoader';
import { charThemeVars } from '../../utils/Common';
import { IMAGE_FOLDERS } from '../../data/db';
import type { RankingEntry } from '../../store/useRankingsStore';

interface RankingTagSearchProps {
  entries: RankingEntry[];
  tags: string[];
  onChange: (tags: string[]) => void;
}

/** Character search: picks become tags, and teams must have every one. */
export const RankingTagSearch: React.FC<RankingTagSearchProps> = ({ entries, tags, onChange }) => {
  const [text, setText] = useState('');

  // Only characters that still share a team with every tag.
  const suggestions = useMemo(() => {
    const names = new Set(entries.filter(e => tags.every(tag => e.characters.includes(tag))).flatMap(e => e.characters));
    const term = text.trim().toLowerCase();
    return DataLoader.charList.filter(name => names.has(name) && !tags.includes(name) && name.toLowerCase().includes(term));
  }, [entries, tags, text]);

  const { open, handleKeyDown, inputProps, showPopup, popupProps } = useSuggestionPopup(
    suggestions.length,
    index => {
      onChange([...tags, suggestions[index]]);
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
          {tags.map(tag => (
            <span key={tag} className="type-tag" style={charThemeVars(DataLoader.characterDB[tag]) as React.CSSProperties}>
              <AvatarIcon name={tag} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-sm" />
              {tag}
              <button type="button" className="type-tag-remove" aria-label={`Remove ${tag}`} onClick={() => onChange(tags.filter(t => t !== tag))}>×</button>
            </span>
          ))}
          {tags.length > 1 && <button type="button" className="tag-search-clear" onClick={() => onChange([])}>Clear</button>}
        </div>
      )}
    </div>
  );
};
