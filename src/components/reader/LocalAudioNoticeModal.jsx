import React from 'react';
import { connectLocalAudioFolder } from '../../services/TtsAudioCacheService';

/**
 * First-Play Local Audio Folder / Offline Audio Notice Dialog.
 */
export default function LocalAudioNoticeModal({
  isOpen,
  onClose,
  localAudioFolder,
  localFolderError,
  setLocalFolderError,
  isConnectingFolder,
  setIsConnectingFolder,
  refreshLocalFolderStatus,
  onContinuePlay,
  tr,
}) {
  if (!isOpen) return null;

  return (
    <div className="dict-model-modal-backdrop" onClick={onClose}>
      <div className="dict-model-modal" onClick={(e) => e.stopPropagation()} style={{ maxWidth: '430px' }}>
        {localAudioFolder.supported && !localAudioFolder.connected ? (
          <>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '1.05rem', fontWeight: 800 }}>
              {localAudioFolder.needsReconnect
                ? tr('reader.modal_audio_reconnect')
                : tr('reader.modal_audio_save')}
            </h3>
            <p style={{ margin: '0 0 14px 0', fontSize: '0.88rem', lineHeight: 1.5, opacity: 0.92 }}>
              {localAudioFolder.needsReconnect ? (
                <>
                  Your browser needs one-click permission to resume saving and playing real audio files in{' '}
                  <strong>{localAudioFolder.folderName}</strong>.
                </>
              ) : (
                <>
                  You are paying AI Credits for audio narration. Connect a local folder once so all generated TTS audio and audiobooks are saved as <strong>real files on your hard drive</strong> and can never disappear if your browser cache is cleared.
                </>
              )}
            </p>
            {localFolderError && (
              <div style={{ marginBottom: '12px', padding: '8px 10px', borderRadius: '6px', background: 'rgba(239, 68, 68, 0.14)', border: '1px solid rgba(239, 68, 68, 0.4)', color: '#fca5a5', fontSize: '0.8rem' }}>
                {localFolderError}
              </div>
            )}
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap' }}>
              <button
                type="button"
                disabled={isConnectingFolder}
                onClick={() => {
                  try { localStorage.setItem('be_seen_local_folder_prompt', '1'); } catch (_) {}
                  onClose();
                  onContinuePlay();
                }}
                style={{
                  padding: '9px 14px',
                  borderRadius: '8px',
                  border: '1px solid var(--glass-border)',
                  background: 'transparent',
                  color: 'inherit',
                  fontWeight: 600,
                  fontSize: '0.84rem',
                  cursor: 'pointer',
                }}
              >
                {tr('reader.modal_not_now')}
              </button>
              <button
                type="button"
                disabled={isConnectingFolder}
                onClick={async () => {
                  setIsConnectingFolder(true);
                  setLocalFolderError('');
                  try {
                    await connectLocalAudioFolder({ pickNew: !localAudioFolder.needsReconnect });
                    await refreshLocalFolderStatus();
                    try { localStorage.setItem('be_seen_local_folder_prompt', '1'); } catch (_) {}
                    onClose();
                    onContinuePlay();
                  } catch (err) {
                    if (err?.name !== 'AbortError') {
                      setLocalFolderError(err?.message || 'Could not connect local folder.');
                    }
                  } finally {
                    setIsConnectingFolder(false);
                  }
                }}
                style={{
                  padding: '9px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#B44B2A',
                  color: '#FFFFFF',
                  fontWeight: 800,
                  fontSize: '0.86rem',
                  cursor: isConnectingFolder ? 'wait' : 'pointer',
                }}
              >
                {isConnectingFolder
                  ? tr('reader.modal_connecting')
                  : localAudioFolder.needsReconnect
                    ? `"${localAudioFolder.folderName}"`
                    : tr('reader.modal_connect_folder')}
              </button>
            </div>
          </>
        ) : (
          <>
            <h3 style={{ margin: '0 0 10px 0', fontSize: '1.05rem', fontWeight: 800 }}>
              {tr('reader.modal_offline_audio')}
            </h3>
            <p style={{ margin: '0 0 16px 0', fontSize: '0.88rem', lineHeight: 1.5, opacity: 0.92 }}>
              {localAudioFolder.isNative
                ? 'Generated audio is automatically saved as real files on your device for free offline replay. To move a book with all audio included, long-press the book in your Library and tap Export.'
                : 'Generated audio is automatically saved offline with your book for free replay. To back up or move a book with all audio included, long-press the book in your Library and tap Export.'}
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={() => {
                  try { localStorage.setItem('be_seen_persistent_audio_notice', '1'); } catch (_) {}
                  onClose();
                  onContinuePlay();
                }}
                style={{
                  padding: '9px 18px',
                  borderRadius: '8px',
                  border: 'none',
                  background: '#B44B2A',
                  color: '#FFFFFF',
                  fontWeight: 800,
                  fontSize: '0.88rem',
                  cursor: 'pointer',
                }}
              >
                {tr('reader.modal_got_it_play')}
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
