import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownToLine,
  Code,
  Mail,
  Paperclip,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { parseEmailFile } from './engines/email-parser.js';
import { choiceInput, numberInput, textResult, useWorkspaceWebMcp } from './webmcp.js';

function downloadAttachment(att) {
  const blob = new Blob([att.data], { type: att.mime || 'application/octet-stream' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = att.filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

function buildSafeEmailDoc(sanitizedHtml) {
  return `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:;"><style>
body{margin:16px;font:14px/1.55 system-ui,-apple-system,sans-serif;color:#111827;background:#ffffff;word-break:break-word;}
img{max-width:100%;height:auto;}blockquote{border-left:3px solid #cbd5e1;margin:8px 0;padding-left:12px;color:#475569;}
</style></head><body>${sanitizedHtml}</body></html>`;
}

export function EmailViewer({ tool, incoming, remember }) {
  const [file, setFile] = useState(null);
  const [messages, setMessages] = useState([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [viewMode, setViewMode] = useState('html');
  const [showRawHeaders, setShowRawHeaders] = useState(false);
  const [filter, setFilter] = useState('');
  const [sanitizedHtml, setSanitizedHtml] = useState('');
  const [error, setError] = useState('');
  const picker = useRef(null);

  useEffect(() => {
    if (incoming?.length) setFile(incoming[0]);
  }, [incoming]);

  useEffect(() => {
    let active = true;
    setError('');
    setMessages([]);
    setSelectedIndex(0);
    if (!file) return;
    void (async () => {
      try {
        const buf = new Uint8Array(await file.arrayBuffer());
        const parsed = parseEmailFile(buf, file.name);
        if (!active) return;
        setMessages(parsed);
        setViewMode(parsed[0]?.htmlBody ? 'html' : 'text');
      } catch (err) {
        if (active) setError(err?.message || 'Could not parse this email file.');
      }
    })();
    return () => { active = false; };
  }, [file]);

  const current = messages[selectedIndex] || null;

  useEffect(() => {
    let active = true;
    if (!current?.htmlBody) {
      setSanitizedHtml('');
      return;
    }
    void (async () => {
      const DOMPurify = (await import('dompurify')).default;
      if (!active) return;
      // Strip any remote http/https images so tracking pixels never leak metadata.
      const clean = DOMPurify.sanitize(current.htmlBody, {
        FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'form'],
        ALLOW_UNKNOWN_PROTOCOLS: false,
      });
      setSanitizedHtml(buildSafeEmailDoc(clean));
    })();
    return () => { active = false; };
  }, [current]);

  const visibleMessages = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return messages
      .map((msg, idx) => ({ msg, idx }))
      .filter(({ msg }) => !q || `${msg.subject} ${msg.from} ${msg.to} ${msg.textBody}`.toLowerCase().includes(q));
  }, [messages, filter]);

  useWorkspaceWebMcp(
    tool,
    {
      action: choiceInput('Viewer action', ['status', 'select_message', 'headers', 'body', 'list_attachments']),
      messageIndex: numberInput('1-based message index for .mbox files', 1, 99999, true),
    },
    { description: 'Inspect local .eml and .mbox messages, authentication headers, body text, and attachments in the local Email Viewer.', readOnly: true },
    async (args) => {
      if (!messages.length) {
        return { status: 'needs_file', message: 'Open a local .eml or .mbox file in the Email Viewer first.' };
      }
      const action = args.action || 'status';
      if (action === 'status') {
        return {
          status: 'ok',
          file: file.name,
          messageCount: messages.length,
          selectedMessage: selectedIndex + 1,
          subject: current?.subject,
          from: current?.from,
          attachmentsCount: current?.attachments.length || 0,
        };
      }
      if (action === 'select_message') {
        const idx = Math.min(messages.length - 1, Math.max(0, (args.messageIndex || 1) - 1));
        setSelectedIndex(idx);
        return { status: 'ok', selectedMessage: idx + 1, subject: messages[idx].subject };
      }
      if (action === 'headers') {
        const text = (current?.headers || []).map((h) => `${h.name}: ${h.value}`).join('\n');
        return { status: 'ok', authFlags: current?.authFlags, receivedHops: current?.receivedHops, ...textResult(text) };
      }
      if (action === 'body') {
        return { status: 'ok', ...textResult(current?.textBody || current?.htmlBody?.replace(/<[^>]+>/g, ' ') || '') };
      }
      if (action === 'list_attachments') {
        return {
          status: 'ok',
          attachments: (current?.attachments || []).map((a) => ({ filename: a.filename, mime: a.mime, size: a.size })),
        };
      }
      return { status: 'error', message: 'Unknown action.' };
    },
  );

  return (
    <section className="shell pdf-workspace">
      <div className="tool-heading">
        <Mail size={33} />
        <div>
          <h1>{tool.name}</h1>
          <p className="muted">{tool.description}</p>
        </div>
      </div>

      <div className="panel stack">
        <div className="pdf-controls">
          <input
            type="file"
            accept=".eml,.mbox,message/rfc822"
            hidden
            ref={picker}
            onChange={(e) => {
              const picked = e.target.files?.[0];
              e.target.value = '';
              if (!picked) return;
              setFile(picked);
              remember([picked]);
            }}
          />
          <button type="button" className="btn accent" onClick={() => picker.current.click()}>
            <Upload size={15} /> Open .eml or .mbox
          </button>
          {current && (
            <>
              <button
                type="button"
                className={`btn${viewMode === 'html' ? ' accent' : ''}`}
                disabled={!current.htmlBody}
                onClick={() => setViewMode('html')}
              >
                Sandboxed HTML
              </button>
              <button
                type="button"
                className={`btn${viewMode === 'text' ? ' accent' : ''}`}
                onClick={() => setViewMode('text')}
              >
                Plain Text
              </button>
              <button
                type="button"
                className={`btn${showRawHeaders ? ' accent' : ''}`}
                onClick={() => setShowRawHeaders((v) => !v)}
              >
                <Code size={14} /> Headers ({current.headers.length})
              </button>
            </>
          )}
        </div>

        {error && <p role="alert" className="error">{error}</p>}

        {!file && (
          <div className="empty">
            <Mail size={26} />
            <strong>Open a local .eml message or .mbox archive</strong>
            <p>Inspect headers, SPF/DKIM/DMARC status, attachments, and HTML safely offline. Remote images and tracking pixels are blocked.</p>
          </div>
        )}

        {messages.length > 1 && (
          <div className="stack" style={{ border: '1px solid var(--rule)', borderRadius: 6, padding: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Search size={14} />
              <input
                type="search"
                placeholder={`Filter ${messages.length} messages in ${file.name}…`}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                style={{ flex: 1 }}
              />
            </div>
            <div style={{ display: 'grid', gap: 4, maxHeight: 180, overflow: 'auto' }}>
              {visibleMessages.slice(0, 200).map(({ msg, idx }) => (
                <button
                  key={idx}
                  type="button"
                  className={`btn${idx === selectedIndex ? ' accent' : ''}`}
                  style={{ justifyContent: 'space-between', textAlign: 'left', fontSize: '.8rem' }}
                  onClick={() => {
                    setSelectedIndex(idx);
                    setViewMode(msg.htmlBody ? 'html' : 'text');
                  }}
                >
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    #{idx + 1} · {msg.subject}
                  </span>
                  <small style={{ opacity: 0.8, marginLeft: 8 }}>{msg.from.slice(0, 32)}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        {current && (
          <div className="stack">
            <div className="panel stack" style={{ padding: 14, gap: 6 }}>
              <h2 style={{ margin: 0, fontSize: '1.15rem' }}>{current.subject}</h2>
              <div style={{ fontSize: '.84rem', display: 'grid', gap: 3 }}>
                <div><strong>From:</strong> {current.from}</div>
                {current.to && <div><strong>To:</strong> {current.to}</div>}
                {current.cc && <div><strong>Cc:</strong> {current.cc}</div>}
                {current.date && <div><strong>Date:</strong> {current.date}</div>}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 6, fontSize: '.76rem', fontFamily: 'var(--mono)' }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '3px 8px', borderRadius: 4, background: 'var(--input)', border: '1px solid var(--rule)' }}>
                  <ShieldCheck size={13} /> SPF: {current.authFlags.spf}
                </span>
                <span style={{ padding: '3px 8px', borderRadius: 4, background: 'var(--input)', border: '1px solid var(--rule)' }}>
                  DKIM: {current.authFlags.dkim}
                </span>
                <span style={{ padding: '3px 8px', borderRadius: 4, background: 'var(--input)', border: '1px solid var(--rule)' }}>
                  DMARC: {current.authFlags.dmarc}
                </span>
                <span style={{ padding: '3px 8px', borderRadius: 4, background: 'var(--input)', border: '1px solid var(--rule)' }}>
                  Received hops: {current.receivedHops}
                </span>
              </div>
            </div>

            {current.attachments.length > 0 && (
              <div className="panel stack" style={{ padding: 12, gap: 8 }}>
                <strong style={{ fontSize: '.85rem', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Paperclip size={14} /> Attachments ({current.attachments.length})
                </strong>
                <div className="pdf-controls">
                  {current.attachments.map((att, i) => (
                    <button key={i} type="button" className="btn" onClick={() => downloadAttachment(att)}>
                      <ArrowDownToLine size={14} /> {att.filename} ({(att.size / 1024).toFixed(1)} KB)
                    </button>
                  ))}
                </div>
              </div>
            )}

            {showRawHeaders && (
              <pre style={{ margin: 0, padding: 12, background: 'var(--input)', border: '1px solid var(--rule)', borderRadius: 6, maxHeight: 240, overflow: 'auto', fontSize: '.76rem', whiteSpace: 'pre-wrap' }}>
                {current.headers.map((h) => `${h.name}: ${h.value}`).join('\n')}
              </pre>
            )}

            {viewMode === 'html' && sanitizedHtml ? (
              <iframe
                title="Sandboxed email HTML body"
                sandbox=""
                srcDoc={sanitizedHtml}
                style={{ width: '100%', minHeight: 440, border: '1px solid var(--rule)', borderRadius: 6, background: '#ffffff' }}
              />
            ) : (
              <pre style={{ margin: 0, padding: 14, background: 'var(--input)', border: '1px solid var(--rule)', borderRadius: 6, minHeight: 220, maxHeight: '60dvh', overflow: 'auto', whiteSpace: 'pre-wrap', fontSize: '.86rem' }}>
                {current.textBody || '(No plain-text body in this message.)'}
              </pre>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
