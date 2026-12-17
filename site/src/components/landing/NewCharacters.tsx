import React from 'react';
import { IMAGE_FOLDERS, LATEST_CHARACTERS } from '../../data/db';
import { ROLE_LABELS } from '../../data/rankingRoles';
import { guidePath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';
import { rolesOf } from '../../store/useRankingsStore';
import type { RankingEntry } from '../../store/useRankingsStore';
import { charThemeVars } from '../../utils/Common';
import { DataLoader } from '../../utils/DataLoader';
import { AvatarIcon } from '../common/AvatarIcon';
import { RouteLink } from '../common/RouteLink';

/** A card per latest character, opening their guide. */
export const NewCharacters: React.FC<{ entries: RankingEntry[] }> = ({ entries }) => (
  <div className="landing-new-grid">
    {LATEST_CHARACTERS.map(name => {
      const character = DataLoader.characterDB[name];
      const teams = entries.filter(entry => entry.characters.includes(name)).length;
      const roles = rolesOf({ character: name, slot: null }, entries, []).map(i => ROLE_LABELS[i]);
      return (
        <RouteLink key={name} className="art-card" href={guidePath(name)} onNavigate={() => goTo(guidePath(name))} style={charThemeVars(character) as React.CSSProperties}>
          <AvatarIcon name={name} folder={IMAGE_FOLDERS.CHARACTERS} className="art-card-img landing-new-art" />
          <span className="landing-new-tag caps-tag pill-badge">New</span>
          <div className="landing-new-text">
            <h3>{name}</h3>
            <span>{character?.element} · {character?.weaponType}</span>
            {/* Keeps its line while the rankings load. */}
            <span className="text-dim">{teams > 0 ? `${roles.join(' / ')} · ${teams} team${teams === 1 ? '' : 's'}` : ' '}</span>
          </div>
        </RouteLink>
      );
    })}
  </div>
);
