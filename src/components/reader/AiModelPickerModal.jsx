import React from 'react';
import { TRANSLATION_MODELS, estimateModelLookupPricing } from '../../reader/constants';

/**
 * AI Model & Reasoning Picker Modal (shared across PC Desktop, Mobile Web, and Android).
 */
export default function AiModelPickerModal({
  isOpen,
  onClose,
  readerSettings,
  updateSetting,
  onModelChanged,
  tr,
}) {
  if (!isOpen) return null;

  return (
    <div className="dict-model-modal-backdrop" onClick={onClose}>
      <div className="dict-model-modal" onClick={(e) => e.stopPropagation()}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '14px' }}>
          <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800 }}>
            {tr('reader.modal_reasoning_title')}
          </h3>
          <button
            type="button"
            onClick={onClose}
            style={{ background: 'transparent', border: 'none', color: 'inherit', fontSize: '1.5rem', cursor: 'pointer', lineHeight: 1 }}
            aria-label="Close"
          >
            &times;
          </button>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            padding: '10px 12px',
            borderRadius: '10px',
            border: '1.5px solid rgba(128,128,128,0.25)',
            marginBottom: '14px',
          }}
        >
          <div>
            <div style={{ fontSize: '0.9rem', fontWeight: 700 }}>{tr('reader.modal_reasoning_label')}</div>
            <div style={{ fontSize: '0.75rem', opacity: 0.72, marginTop: '2px' }}>
              {Boolean(readerSettings.aiReasoningEnabled)
                ? tr('reader.modal_reasoning_on')
                : tr('reader.modal_reasoning_off')}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              updateSetting('aiReasoningEnabled', !Boolean(readerSettings.aiReasoningEnabled));
              updateSetting('aiModelUserSet', true);
            }}
            style={{
              padding: '6px 14px',
              borderRadius: '999px',
              border: 'none',
              fontWeight: 800,
              fontSize: '0.8rem',
              cursor: 'pointer',
              flexShrink: 0,
              background: Boolean(readerSettings.aiReasoningEnabled) ? '#2563eb' : 'rgba(128,128,128,0.3)',
              color: Boolean(readerSettings.aiReasoningEnabled) ? '#ffffff' : 'inherit',
            }}
          >
            {Boolean(readerSettings.aiReasoningEnabled) ? tr('reader.modal_on') : tr('reader.modal_off')}
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          {TRANSLATION_MODELS.map((m) => {
            const activeId = readerSettings.translationModel || 'google/gemini-2.5-flash-lite';
            const isSelected = activeId === m.id;
            const est = estimateModelLookupPricing(m, Boolean(readerSettings.aiReasoningEnabled));
            return (
              <button
                key={m.id}
                type="button"
                className={`dict-model-option ${isSelected ? 'active' : ''}`}
                onClick={() => {
                  const prevId = activeId;
                  updateSetting('translationModel', m.id);
                  updateSetting('aiModelUserSet', true);
                  if (m.id !== prevId && typeof onModelChanged === 'function') {
                    const triggeredComparison = onModelChanged(m.id);
                    if (triggeredComparison) onClose();
                  }
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', gap: '8px' }}>
                  <span style={{ fontWeight: 800, fontSize: '0.92rem' }}>{m.short}</span>
                  <span style={{ fontSize: '0.78rem', fontWeight: 700, color: isSelected ? '#2563eb' : 'inherit', opacity: isSelected ? 1 : 0.85 }}>
                    ~{est.perCent} lookups / 1¢
                  </span>
                </div>
                <div style={{ fontSize: '0.74rem', opacity: 0.72 }}>
                  {est.effectiveOutLabel}
                </div>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
