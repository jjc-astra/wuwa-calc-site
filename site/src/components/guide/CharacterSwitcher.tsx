import React from 'react';
import { IconSelect } from '../common/IconSelect';
import { IMAGE_FOLDERS } from '../../data/db';
import { guidePath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';
import { useRankedCharacters } from './useRankedCharacters';

/** Searchable picker that opens a ranked character's guide. */
export const CharacterSwitcher: React.FC<{ placeholder: string; current?: string }> = ({ placeholder, current }) => {
  const { rankedCharacters } = useRankedCharacters();
  return (
    <div className="guide-switcher">
      <IconSelect
        value=""
        options={[...rankedCharacters].filter(name => name !== current).sort().map(name => ({ value: name }))}
        onChange={name => goTo(guidePath(name))}
        iconFolder={IMAGE_FOLDERS.CHARACTERS}
        iconShape="circle"
        placeholder={placeholder}
        className="base-btn text-xs"
        disabled={rankedCharacters.size === 0}
        searchable
      />
    </div>
  );
};
