import React, { type ReactNode } from 'react';

interface ConfirmModalProps {
    open: boolean;
    title: string;
    /** One line on the consequence, for anything destructive. */
    description?: string;
    /** Extra controls or form content shown above the action buttons. */
    content?: ReactNode;
    confirmLabel?: string;
    cancelLabel?: string;
    danger?: boolean;
    busy?: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}

const ConfirmModal: React.FC<ConfirmModalProps> = ({
    open,
    title,
    description,
    content,
    confirmLabel = 'Confirm',
    cancelLabel = 'Cancel',
    danger = false,
    busy = false,
    onConfirm,
    onCancel,
}) => {
    if (!open) return null;

    return (
        <div className="import-modal-overlay" onClick={() => { if (!busy) onCancel(); }}>
            <div
                className={`import-modal-card delete-modal-card confirm-modal-card${content ? ' confirm-modal-card--content' : ''}`}
                role="dialog"
                aria-modal="true"
                aria-label={title}
                onClick={(e) => e.stopPropagation()}
            >
                <h3 className="confirm-modal-title">{title}</h3>
                {content ? (
                    <div className="confirm-modal-content">
                        {description?.trim() && <p className="confirm-modal-description">{description}</p>}
                        {content}
                    </div>
                ) : (
                    <p className="confirm-modal-description">
                        {description?.trim() ? description : 'Are you sure you want to continue?'}
                    </p>
                )}
                <div className="flex gap-2 w-full mt-4 justify-center items-center">

                    <button
                        type="button"
                        onClick={() => { if (!busy) onCancel(); }}
                        className="btn-form-cancel"
                        disabled={busy}
                    >
                        {cancelLabel}
                    </button>
                    <button
                        type="button"
                        onClick={onConfirm}
                        className={danger ? 'btn-form-submit btn-form-submit--danger' : 'btn-form-submit'}
                        disabled={busy}
                    >
                        {busy ? 'Working...' : confirmLabel}
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ConfirmModal;
