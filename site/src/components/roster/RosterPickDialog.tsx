// Picks a roster unit, or optionally the whole team.
import React from 'react';
import { Modal } from '../common/Modal';
import type { TeamSlot } from '../../types';
import { IMAGE_FOLDERS } from '../../data/db';
import { AvatarIcon } from '../common/AvatarIcon';

export type RosterPick = number | 'team';

interface RosterPickDialogProps {
  title: string;
  message: string;
  team: TeamSlot[];
  offerTeam?: boolean;
  onPick: (pick: RosterPick) => void;
  onCancel: () => void;
}

export const RosterPickDialog: React.FC<RosterPickDialogProps> = ({ title, message, team, offerTeam = false, onPick, onCancel }) => (
  <Modal onClose={onCancel}>
    <div className="modal-content">
      <h3>{title}</h3>
      <p className="text-dim">{message}</p>
      <div className="roster-pick-options">
        {offerTeam && (
          <button type="button" className="base-btn roster-pick-option" onClick={() => onPick('team')}>
            Full Team
          </button>
        )}
        {team.filter(slot => slot.character).map(slot => (
          <button key={slot.index} type="button" className="base-btn roster-pick-option" onClick={() => onPick(slot.index)}>
            <AvatarIcon name={slot.character} folder={IMAGE_FOLDERS.CHARACTERS} className="avatar-sm" />
            <span>{slot.character}</span>
          </button>
        ))}
      </div>
    </div>
    <div className="modal-actions">
      <button type="button" className="base-btn text-xs" onClick={onCancel}>Cancel</button>
    </div>
  </Modal>
);
