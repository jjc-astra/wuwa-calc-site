// Compact character/weapon/set avatar row.
import React from 'react';
import { CommonUtils, TooltipManager, charThemeVars, tip } from '../../utils/Common';
import { RouteLink } from './RouteLink';
import { useImageStatus } from '../../hooks/useImageStatus';
import { DataLoader } from '../../utils/DataLoader';
import { IMAGE_FOLDERS } from '../../data/db';
import type { ImageFolder } from '../../data/db';
import type { TeamSlot } from '../../types/index';

const PreviewIcon: React.FC<{ name: string; folder: ImageFolder }> = ({ name, folder }) => {
  const path = CommonUtils.getIconPath(name, folder);
  const { loaded, errored, onLoad, onError } = useImageStatus(path);

  return (
    <>
      {(errored || !loaded) && <span className="preview-char-initial">?</span>}
      {!errored && (
        <img
          className={`preview-img-abs ${loaded ? 'opacity-1' : 'opacity-0'}`}
          src={path}
          alt={name}
          onLoad={onLoad}
          onError={onError}
        />
      )}
    </>
  );
};

interface TeamPreviewProps {
  team: Array<Pick<TeamSlot, 'character' | 'sequence' | 'weapon' | 'rank'> & Partial<Pick<TeamSlot, 'mainSet'>>>;
  showSets?: boolean;
  /** Makes each unit a link. */
  unitLink?: (character: string) => { href: string; tooltip: string; onNavigate: () => void };
}

export const TeamPreview: React.FC<TeamPreviewProps> = ({ team, showSets = false, unitLink }) => (
  <>
    {team.map((slot, i) => {
      const link = slot.character ? unitLink?.(slot.character) : undefined;
      const slotProps = {
        className: 'preview-slot',
        style: charThemeVars(slot.character ? DataLoader.characterDB[slot.character] : undefined) as React.CSSProperties
      };
      const content = (
        <>
          <div className="preview-avatar preview-circle preview-avatar-wrap" {...tip(link?.tooltip ?? (slot.character || 'No Character'))}>
            {slot.character ? (
              <PreviewIcon name={slot.character} folder={IMAGE_FOLDERS.CHARACTERS} />
            ) : (
              <span className="preview-char-initial">?</span>
            )}
          </div>
          <span className="preview-badge">S{slot.sequence || 0}</span>
          <span style={{ color: 'var(--text-disabled)', margin: '0 2px' }}>&middot;</span>
          <div className="preview-avatar preview-rect preview-avatar-wrap" {...tip(slot.weapon || 'No Weapon')}>
            {slot.weapon ? (
              <PreviewIcon name={slot.weapon} folder={IMAGE_FOLDERS.WEAPONS} />
            ) : (
              <span className="preview-char-initial">?</span>
            )}
          </div>
          <span className="preview-badge">R{slot.rank || 1}</span>
          {showSets && (
            <div className="preview-avatar preview-circle preview-avatar-wrap preview-set" {...tip(slot.mainSet || 'No Echo Set')}>
              {slot.mainSet ? (
                <PreviewIcon name={slot.mainSet} folder={IMAGE_FOLDERS.ECHO_SETS} />
              ) : (
                <span className="preview-char-initial">?</span>
              )}
            </div>
          )}
        </>
      );
      return link ? (
        <RouteLink key={i} {...slotProps} href={link.href} onNavigate={() => { TooltipManager.hide(); link.onNavigate(); }}>{content}</RouteLink>
      ) : (
        <div key={i} {...slotProps}>{content}</div>
      );
    })}
  </>
);
