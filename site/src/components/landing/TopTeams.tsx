import React, { useMemo } from 'react';
import { IMAGE_FOLDERS } from '../../data/db';
import { guidePath } from '../../config/routes';
import { goTo } from '../../hooks/useRoute';
import { filterRankingEntries } from '../../store/useRankingsStore';
import type { RankingEntry } from '../../store/useRankingsStore';
import { charThemeVars } from '../../utils/Common';
import { DataLoader } from '../../utils/DataLoader';
import { AvatarIcon } from '../common/AvatarIcon';
import { RouteLink } from '../common/RouteLink';
import { DEFAULT_RANKING_FILTERS } from '../rankings/RankingFilterToolbar';
import { RankingTagBadges, RotationTypeBadge } from '../rankings/RankingRow';

const MAX_TEAMS = 5;

/** The strongest Main DPS units, each with their best S0 team, opening its guide. */
export const TopTeams: React.FC<{ entries: RankingEntry[] }> = ({ entries }) => {
  const teams = useMemo(
    () => filterRankingEntries(entries, { ...DEFAULT_RANKING_FILTERS, show: 'metaTeam' }, [], 'twoMin').slice(0, MAX_TEAMS),
    [entries]
  );
  const best = teams[0]?.dpsStats.twoMinDps ?? 0;

  return (
    <div className="landing-teams">
      {teams.map((entry, i) => {
        const units = entry.characters.filter(Boolean);
        const path = guidePath(units[0], entry.id);
        const dps = entry.dpsStats.twoMinDps;
        return (
          <RouteLink key={entry.id} className="landing-team" href={path} onNavigate={() => goTo(path)} style={charThemeVars(DataLoader.characterDB[units[0]]) as React.CSSProperties}>
            <span className="landing-team-rank">{i + 1}</span>
            <span className="landing-team-units">
              {units.map(name => <AvatarIcon key={name} name={name} folder={IMAGE_FOLDERS.CHARACTERS} />)}
            </span>
            <span className="landing-team-main">
              <span className="landing-team-label">
                <span className="landing-team-names">{units.join(' · ')}</span>
                <RotationTypeBadge type={entry.rotationType} difficulty={entry.difficulty} />
                <RankingTagBadges tags={entry.tags} />
              </span>
              <span className="landing-team-track"><span style={{ width: `${(dps / best) * 100}%` }} /></span>
            </span>
            <span className="landing-team-dps">{Math.round(dps).toLocaleString()} <span className="text-dim">DPS</span></span>
          </RouteLink>
        );
      })}
    </div>
  );
};
