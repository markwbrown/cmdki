import { useEffect, useMemo, useState } from 'react';
import DOMPurify from 'dompurify';
import { marked } from 'marked';
import { api, type DocFile } from '../api';

/**
 * Markdown viewer/editor overlay. Opens any repo-relative .md path via the
 * doc API; the file on disk stays canonical (edits are guarded by mtime so
 * a save never clobbers outside changes). Rendered HTML is sanitized —
 * the dashboard can open docs from any registered repo, and a doc must
 * never be able to script against the local API.
 */

marked.setOptions({ gfm: true, breaks: false });

function splitFrontmatter(content: string): { frontmatter: string | null; body: string } {
  if (!content.startsWith('---\n')) return { frontmatter: null, body: content };
  const end = content.indexOf('\n---', 3);
  if (end === -1) return { frontmatter: null, body: content };
  return {
    frontmatter: content.slice(4, end),
    body: content.slice(content.indexOf('\n', end + 1) + 1),
  };
}

export default function DocOverlay({
  projectId,
  path,
  onClose,
}: {
  projectId: string;
  path: string;
  onClose: () => void;
}) {
  const [doc, setDoc] = useState<DocFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    api.doc(projectId, path).then(setDoc).catch((err: Error) => {
      setDoc(null);
      setError(err.message);
    });
  };
  useEffect(load, [projectId, path]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (editing) setEditing(false);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [editing, onClose]);

  const html = useMemo(() => {
    if (!doc) return { frontmatter: null as string | null, rendered: '' };
    const { frontmatter, body } = splitFrontmatter(doc.content);
    return { frontmatter, rendered: DOMPurify.sanitize(marked.parse(body, { async: false })) };
  }, [doc]);

  const startEdit = () => {
    if (!doc) return;
    setDraft(doc.content);
    setSaveError(null);
    setEditing(true);
  };

  const save = async () => {
    if (!doc) return;
    setSaving(true);
    setSaveError(null);
    try {
      const updated = await api.saveDoc(projectId, doc.path, draft, doc.mtimeMs);
      setDoc(updated);
      setEditing(false);
    } catch (err) {
      setSaveError((err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const dirty = editing && doc !== null && draft !== doc.content;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/70 p-4 pt-12 md:p-10"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !dirty) onClose();
      }}
    >
      <div className="flex max-h-full w-full max-w-3xl flex-col overflow-hidden rounded-lg border border-zinc-700 bg-zinc-950 shadow-2xl">
        <header className="flex items-center gap-3 border-b border-zinc-800 px-5 py-3">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium text-zinc-100">{doc?.title ?? path}</p>
            <p className="mono truncate text-xs text-zinc-500">{path}</p>
          </div>
          <div className="ml-auto flex shrink-0 items-center gap-2">
            {doc && !editing && (
              <button
                onClick={startEdit}
                className="rounded-md border border-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:border-zinc-500"
              >
                Edit
              </button>
            )}
            {editing && (
              <>
                <button
                  onClick={() => setEditing(false)}
                  disabled={saving}
                  className="rounded-md border border-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:border-zinc-500 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  onClick={save}
                  disabled={saving || !dirty}
                  className="rounded-md bg-emerald-600 px-3 py-1 text-xs font-medium text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {saving ? 'Saving…' : 'Save'}
                </button>
              </>
            )}
            <button
              onClick={onClose}
              aria-label="Close"
              className="rounded-md px-2 py-1 text-sm text-zinc-500 hover:text-zinc-200"
            >
              ✕
            </button>
          </div>
        </header>

        {saveError && (
          <div className="flex items-center gap-3 border-b border-red-900/50 bg-red-950/40 px-5 py-2 text-xs text-red-300">
            <span>{saveError}</span>
            {saveError.includes('changed on disk') && (
              <button
                onClick={() => {
                  load();
                  setEditing(false);
                }}
                className="rounded border border-red-800 px-2 py-0.5 hover:bg-red-900/40"
              >
                Reload from disk
              </button>
            )}
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto">
          {error && <p className="p-6 text-sm text-red-300">{error}</p>}
          {!error && !doc && <p className="p-6 text-sm text-zinc-500">Loading…</p>}
          {doc && editing && (
            <textarea
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              spellCheck={false}
              autoFocus
              className="mono block h-[65vh] w-full resize-none bg-zinc-950 p-5 text-[13px] leading-relaxed text-zinc-200 outline-none"
            />
          )}
          {doc && !editing && (
            <div className="p-6">
              {html.frontmatter && (
                <pre className="mono mb-5 overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900/60 p-3 text-xs text-zinc-500">
                  {html.frontmatter}
                </pre>
              )}
              <div className="md-body" dangerouslySetInnerHTML={{ __html: html.rendered }} />
            </div>
          )}
        </div>

        {doc && (
          <footer className="border-t border-zinc-800 px-5 py-2 text-xs text-zinc-600">
            {doc.size} bytes · saved {new Date(doc.mtimeMs).toLocaleString()}
            {dirty && <span className="ml-2 text-amber-400">· unsaved changes</span>}
          </footer>
        )}
      </div>
    </div>
  );
}
