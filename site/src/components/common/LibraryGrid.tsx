// Icon-grid library for the Builder and Character Guide.
import React from 'react';
import { charThemeVars, TooltipManager, tip } from '../../utils/Common';
import { DataLoader } from '../../utils/DataLoader';
import { AvatarIcon } from './AvatarIcon';
import { IMAGE_FOLDERS } from '../../data/db';
import type { ImageFolder } from '../../data/db';

interface LibrarySearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
}

export const LibrarySearchInput: React.FC<LibrarySearchInputProps> = ({ value, onChange, placeholder }) => (
  <div style={{ padding: '1.25rem 1.25rem 1rem 1.25rem', flexShrink: 0 }}>
    <input
      type="text"
      className="form-input library-search-input"
      placeholder={placeholder}
      value={value}
      onChange={e => onChange(e.target.value)}
      style={{
        width: '100%',
        maxWidth: '25rem',
        padding: '0.625rem 0.9375rem',
        fontSize: '0.9rem',
        background: 'var(--bg-well)',
        borderRadius: '0.375rem'
      }}
    />
  </div>
);

export const matchesLibrarySearch = (item: string, search: string): boolean =>
  item.toLowerCase().includes(search.toLowerCase().trim());

interface LibrarySectionProps {
  title: string;
  children: React.ReactNode;
}

export const LibrarySection: React.FC<LibrarySectionProps> = ({ title, children }) => (
  <div className="grid-section" style={{ width: '100%' }}>
    <div
      className="text-gold mb-4px"
      style={{ fontSize: '1.1em', fontWeight: 'bold', borderBottom: '1px solid #444', paddingBottom: '0.25rem' }}
    >
      {title}
    </div>
    <div
      className="item-grid"
      style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(auto-fill, minmax(6.25rem, 1fr))',
        gap: '0.75rem',
        marginTop: '0.75rem',
        width: '100%'
      }}
    >
      {children}
    </div>
  </div>
);

interface LibraryCardProps {
  itemName: string;
  imgFolder: ImageFolder;
  rarity?: number;
  dimmed?: boolean;
  dimmedTooltip?: string;
  onClick: () => void;
  // Corner overlay.
  badge?: React.ReactNode;
}

/** A small art card: just the name and, for units and weapons, the rarity bar. */
export const LibraryCard: React.FC<LibraryCardProps> = ({ itemName, imgFolder, rarity = 5, dimmed = false, dimmedTooltip, onClick, badge }) => {
  const isEmblem = imgFolder === IMAGE_FOLDERS.ECHO_SETS || imgFolder === IMAGE_FOLDERS.SYSTEM;
  const hasRarity = imgFolder === IMAGE_FOLDERS.CHARACTERS || imgFolder === IMAGE_FOLDERS.WEAPONS;

  return (
    <div
      className={`art-card is-small is-clickable ${isEmblem ? 'is-emblem' : ''} ${hasRarity ? `rarity-${rarity}` : ''} ${dimmed ? 'is-dimmed' : ''}`}
      style={imgFolder === IMAGE_FOLDERS.CHARACTERS ? charThemeVars(DataLoader.characterDB[itemName]) as React.CSSProperties : undefined}
      onClick={() => {
        // Unmounting skips mouseleave.
        TooltipManager.hide();
        onClick();
      }}
      {...(dimmed && dimmedTooltip ? tip(dimmedTooltip) : {})}
    >
      <AvatarIcon name={itemName} folder={imgFolder} className="art-card-img" />
      {badge}
      <span className="art-card-name">{itemName}</span>
    </div>
  );
};
