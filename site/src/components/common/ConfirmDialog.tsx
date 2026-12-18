// Styled confirm() replacement for destructive actions.
import React from 'react';
import { Modal } from './Modal';

interface ConfirmDialogProps {
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  title, message, confirmLabel = 'Confirm', cancelLabel = 'Cancel', onConfirm, onCancel
}) => (
  <Modal onClose={onCancel}>
    <div className="modal-content">
      <h3>{title}</h3>
      <p className="text-dim">{message}</p>
    </div>
    <div className="modal-actions">
      <button type="button" className="base-btn text-xs" onClick={onCancel}>{cancelLabel}</button>
      <button type="button" className="base-btn text-xs btn-primary" onClick={onConfirm}>{confirmLabel}</button>
    </div>
  </Modal>
);
