import React, { useEffect, useState } from 'react';
import { useStore } from '../state/AppStore';

/**
 * In-app replacement for window.prompt (Electron doesn't support it). Driven
 * by store.promptRequest; resolves the awaiting promise on OK/Cancel.
 */
export function PromptModalHost() {
  const { promptRequest } = useStore();
  const [value, setValue] = useState('');

  useEffect(() => {
    setValue(promptRequest?.defaultValue ?? '');
  }, [promptRequest]);

  if (!promptRequest) return null;

  const submit = () => promptRequest.resolve(value.trim() ? value.trim() : null);

  return (
    <div className="modal-backdrop" onClick={() => promptRequest.resolve(null)}>
      <div className="modal" style={{ width: 'min(440px, 92vw)' }} onClick={(e) => e.stopPropagation()}>
        <h3 style={{ marginTop: 0 }}>{promptRequest.message}</h3>
        <input
          autoFocus
          style={{ width: '100%' }}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') submit();
            if (e.key === 'Escape') promptRequest.resolve(null);
          }}
        />
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 14 }}>
          <button className="small" onClick={() => promptRequest.resolve(null)}>
            Cancel
          </button>
          <button className="small primary" onClick={submit}>
            OK
          </button>
        </div>
      </div>
    </div>
  );
}
