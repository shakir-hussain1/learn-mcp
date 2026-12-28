import type { Note, NoteSummary, NoteTag, SortOrder } from "./schemas.ts";

export interface NoteScope {
  orgId: string;
  userId: string;
}

// Every KV key carries BOTH the verified company (org) ID and owner user ID
// from the OAuth token — never from tool input.
function userPrefix(scope: NoteScope): string {
  return `org:${scope.orgId}:user:${scope.userId}:note:`;
}

function noteKey(scope: NoteScope, id: string): string {
  return `${userPrefix(scope)}${id}`;
}

function summarize(note: Note): NoteSummary {
  const preview =
    note.body.length > 100 ? `${note.body.slice(0, 97)}...` : note.body;
  return {
    id: note.id,
    title: note.title,
    account: note.account,
    tags: note.tags,
    preview,
    updatedAt: note.updatedAt,
  };
}

export async function createNote(
  kv: KVNamespace,
  scope: NoteScope,
  input: {
    title: string;
    body: string;
    account?: string;
    tags: NoteTag[];
  },
): Promise<Note> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const note: Note = {
    id,
    title: input.title,
    body: input.body,
    account: input.account ?? null,
    tags: [...new Set(input.tags)],
    createdAt: now,
    updatedAt: now,
  };

  await kv.put(noteKey(scope, id), JSON.stringify(note));
  return note;
}

export async function getNote(
  kv: KVNamespace,
  scope: NoteScope,
  id: string,
): Promise<Note | null> {
  const raw = await kv.get(noteKey(scope, id));
  if (!raw) return null;
  return JSON.parse(raw) as Note;
}

export async function deleteNote(
  kv: KVNamespace,
  scope: NoteScope,
  id: string,
): Promise<Note | null> {
  const existing = await getNote(kv, scope, id);
  if (!existing) return null;
  await kv.delete(noteKey(scope, id));
  return existing;
}

export async function listNotes(
  kv: KVNamespace,
  scope: NoteScope,
  options: {
    tag?: NoteTag;
    sort: SortOrder;
    limit: number;
    cursor?: string;
  },
): Promise<{ notes: NoteSummary[]; nextCursor: string | null }> {
  const prefix = userPrefix(scope);
  const allNotes: Note[] = [];
  let kvCursor: string | undefined;

  do {
    const page = await kv.list({
      prefix,
      limit: 1000,
      ...(kvCursor ? { cursor: kvCursor } : {}),
    });

    const values = await Promise.all(
      page.keys.map((key) => kv.get(key.name)),
    );
    for (const raw of values) {
      if (!raw) continue;
      const note = JSON.parse(raw) as Note;
      if (!options.tag || note.tags.includes(options.tag)) {
        allNotes.push(note);
      }
    }

    kvCursor = page.list_complete ? undefined : page.cursor;
  } while (kvCursor);

  allNotes.sort((a, b) => {
    const diff = Date.parse(b.updatedAt) - Date.parse(a.updatedAt);
    if (diff !== 0) {
      return options.sort === "newest" ? diff : -diff;
    }
    return a.id.localeCompare(b.id);
  });

  const offset = options.cursor ? Number.parseInt(options.cursor, 10) : 0;
  const safeOffset = Number.isFinite(offset) && offset >= 0 ? offset : 0;
  const slice = allNotes.slice(safeOffset, safeOffset + options.limit);
  const nextOffset = safeOffset + slice.length;

  return {
    notes: slice.map(summarize),
    nextCursor: nextOffset < allNotes.length ? String(nextOffset) : null,
  };
}
