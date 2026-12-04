import { BaseNote, CreateGeneralNotePayload, UpdateGeneralNotePayload } from '@/shared/types/project-note'
import { ID, Query } from 'appwrite'
import { db } from '../appwrite'
import { listAllRows } from '../appwrite-pagination'

const DB_ID = process.env.NEXT_PUBLIC_DB_ID!
const TABLE_ID = process.env.NEXT_PUBLIC_TABLE_GENERAL_NOTES!

export const getGeneralNotes = async (userId: string): Promise<BaseNote[]> => {
	const response = await listAllRows({
		databaseId: DB_ID,
		tableId: TABLE_ID,
		queries: [Query.equal('userId', userId), Query.orderDesc('$updatedAt')],
		pageSize: 200,
	})

	return response.rows as unknown as BaseNote[]
}

export const createGeneralNote = async (data: CreateGeneralNotePayload): Promise<BaseNote> => {
	const response = await db.createRow({
		databaseId: DB_ID,
		tableId: TABLE_ID,
		rowId: ID.unique(),
		data,
	})

	return response as unknown as BaseNote
}

export const updateGeneralNote = async (noteId: string, data: UpdateGeneralNotePayload): Promise<BaseNote> => {
	const response = await db.updateRow({
		databaseId: DB_ID,
		tableId: TABLE_ID,
		rowId: noteId,
		data,
	})

	return response as unknown as BaseNote
}

export const deleteGeneralNote = async (noteId: string): Promise<void> => {
	await db.deleteRow({
		databaseId: DB_ID,
		tableId: TABLE_ID,
		rowId: noteId,
	})
}
