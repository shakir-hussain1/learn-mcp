import { z } from "zod";

export const NOTE_TAGS = [
  "sales",
  "follow-up",
  "pricing",
  "support",
  "other",
] as const;

export const noteTagSchema = z.enum(NOTE_TAGS);
export type NoteTag = z.infer<typeof noteTagSchema>;

export const sortOrderSchema = z.enum(["newest", "oldest"]);
export type SortOrder = z.infer<typeof sortOrderSchema>;

export const noteIdSchema = z
  .string()
  .trim()
  .regex(
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    "Note ID must be a valid UUID returned by list_notes or create_note.",
  )
  .describe("UUID of the note returned by create_note or list_notes.");

export const noteSchema = z.object({
  id: z.string(),
  title: z.string(),
  body: z.string(),
  account: z.string().nullable(),
  tags: z.array(noteTagSchema),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Note = z.infer<typeof noteSchema>;

export const noteSummarySchema = z.object({
  id: z.string(),
  title: z.string(),
  account: z.string().nullable(),
  tags: z.array(noteTagSchema),
  preview: z.string(),
  updatedAt: z.string(),
});
export type NoteSummary = z.infer<typeof noteSummarySchema>;

export const listNotesInputSchema = z.object({
  tag: noteTagSchema
    .optional()
    .describe("Filter notes to those carrying this tag."),
  sort: sortOrderSchema
    .optional()
    .default("newest")
    .describe("Sort notes by last updated time: 'newest' or 'oldest'."),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .default(20)
    .describe("Maximum number of note summaries to return (1 to 50)."),
  cursor: z
    .string()
    .trim()
    .min(1)
    .max(200)
    .optional()
    .describe("Pagination cursor returned by a previous list_notes call."),
});

export const listNotesOutputSchema = z.object({
  notes: z.array(noteSummarySchema),
  totalReturned: z.number().int(),
  nextCursor: z.string().nullable(),
  noteDataNotice: z.string(),
});

export const getNoteInputSchema = z.object({
  id: noteIdSchema,
});

export const getNoteOutputSchema = z.object({
  note: noteSchema,
  noteDataNotice: z.string(),
});

export const createNoteInputSchema = z.object({
  title: z
    .string()
    .trim()
    .min(1, "Title must not be empty.")
    .max(120, "Title must be 120 characters or fewer.")
    .describe("Short title summarizing the account note."),
  body: z
    .string()
    .trim()
    .min(1, "Body must not be empty.")
    .max(4000, "Body must be 4,000 characters or fewer.")
    .describe("Full note text, such as call details or next steps."),
  account: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .optional()
    .describe("Optional customer or account name, e.g. 'Karachi Foods'."),
  tags: z
    .array(noteTagSchema)
    .max(5, "A note can have at most 5 tags.")
    .optional()
    .default([])
    .describe(
      "Optional tags categorizing the note ('sales', 'follow-up', 'pricing', 'support', 'other').",
    ),
});

export const createNoteOutputSchema = z.object({
  note: noteSchema,
});

export const deleteNoteInputSchema = z.object({
  id: noteIdSchema,
});

export const deleteNoteOutputSchema = z.object({
  deleted: z.boolean(),
  id: z.string(),
  title: z.string(),
});

export const companyMemberSchema = z.object({
  id: z.string(),
  email: z.string(),
  name: z.string(),
  role: z.string(),
});

export const listCompanyMembersInputSchema = z.object({});

export const listCompanyMembersOutputSchema = z.object({
  organization: z.string(),
  role: z.string(),
  members: z.array(companyMemberSchema),
});
