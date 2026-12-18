// Dialog shell: overlay, box and close button, portaled to <body> so no section's stacking context can cover it.
import React from 'react';
import { createPortal } from 'react-dom';

interface ModalProps {
  onClose: () => void;
  // Blocks closing (overlay click and the ×), e.g. while busy.
  locked?: boolean;
  children: React.ReactNode;
}

export const Modal: React.FC<ModalProps> = ({ onClose, locked = false, children }) => createPortal(
  <div className="modal-overlay" onClick={locked ? undefined : onClose}>
    <div className="modal-box" onClick={e => e.stopPropagation()}>
      <button type="button" className="modal-close-x" onClick={onClose} disabled={locked} aria-label="Close">×</button>
      {children}
    </div>
  </div>,
  document.body
);
