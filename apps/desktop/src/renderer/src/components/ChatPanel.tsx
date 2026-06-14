import React, { useEffect, useRef, useState } from 'react';
import { ChatThread } from '@paperdeck/core';
import { useStore } from '../state/AppStore';
import { ipc, newId } from '../lib/ipc';
import { Latex } from './Latex';
import { Icon } from './Icon';

/**
 * The flexible chat field that hangs below any file (paper, workspace doc,
 * code file, report). Context is provided by the parent view as a string.
 */
export function ChatPanel({
  attachedTo,
  getContext,
}: {
  attachedTo: { kind: 'paper' | 'workspace' | 'code' | 'report'; id: string };
  getContext: () => Promise<string>;
}) {
  const { data, mutate, toast } = useStore();
  const [input, setInput] = useState('');
  const [pending, setPending] = useState(false);
  const [open, setOpen] = useState(false);
  const msgsRef = useRef<HTMLDivElement>(null);

  const thread: ChatThread | undefined = data?.chats.find(
    (c) => c.attachedTo.kind === attachedTo.kind && c.attachedTo.id === attachedTo.id,
  );

  useEffect(() => {
    msgsRef.current?.scrollTo({ top: msgsRef.current.scrollHeight });
  }, [thread?.messages.length, open]);

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const text = input.trim();
    if (!text || pending || !data) return;
    setInput('');
    const now = new Date().toISOString();
    mutate((d) => {
      let t = d.chats.find(
        (c) => c.attachedTo.kind === attachedTo.kind && c.attachedTo.id === attachedTo.id,
      );
      if (!t) {
        t = { id: newId('chat'), projectId: d.project.id, attachedTo, messages: [] };
        d.chats.push(t);
      }
      t.messages.push({ role: 'user', content: text, at: now });
    });
    setPending(true);
    try {
      const ctx = await getContext();
      const history = (thread?.messages ?? [])
        .slice(-8)
        .map((m) => `${m.role}: ${m.content}`)
        .join('\n');
      const reply = await ipc.ai(
        'chat',
        `DOCUMENT CONTEXT:\n${ctx.slice(0, 24000)}\n\nCHAT SO FAR:\n${history}\n\nUSER: ${text}`,
      );
      mutate((d) => {
        const t = d.chats.find(
          (c) => c.attachedTo.kind === attachedTo.kind && c.attachedTo.id === attachedTo.id,
        );
        t?.messages.push({ role: 'assistant', content: reply, at: new Date().toISOString() });
      });
    } catch (err) {
      toast(String((err as Error).message ?? err), 'error');
    } finally {
      setPending(false);
    }
  };

  return (
    <div className="chatpanel">
      <button
        className="small"
        style={{ alignSelf: 'flex-start', margin: '6px 14px 0', border: 'none' }}
        onClick={() => setOpen(!open)}
      >
        Chat {thread?.messages.length ? `(${thread.messages.length})` : ''}{' '}
        <Icon name="chevronDown" size={13} style={{ transform: open ? 'none' : 'rotate(-90deg)' }} />
      </button>
      {open && (
        <>
          <div className="msgs" ref={msgsRef}>
            {(thread?.messages ?? []).map((m, i) => (
              <div key={i} className={`chatmsg ${m.role}`}>
                <span className="who">{m.role === 'user' ? 'You' : 'Assistant'}</span>
                <div className="bubble">
                  <Latex text={m.content} />
                </div>
              </div>
            ))}
            {pending && <div className="muted small">thinking…</div>}
          </div>
          <form onSubmit={send}>
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about this document…"
            />
            <button className="primary" disabled={pending}>
              Send
            </button>
          </form>
        </>
      )}
    </div>
  );
}
