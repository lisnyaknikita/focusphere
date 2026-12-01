import { db } from '@/lib/appwrite'
import { CreateKanbanTaskPayload } from '@/shared/types/kanban-task'
import { ID, Query } from 'appwrite'
import { deleteKanbanSubtask, getKanbanSubtasks } from './subtasks'

const KANBAN_TASKS_PAGE_SIZE = 500

export const getKanbanTasks = async (projectId: string) => {
	const databaseId = process.env.NEXT_PUBLIC_DB_ID!
	const tableId = process.env.NEXT_PUBLIC_TABLE_KANBAN_TASKS!
	const baseQueries = [
		Query.equal('projectId', projectId),
		Query.orderAsc('position'),
		Query.limit(KANBAN_TASKS_PAGE_SIZE),
	]

	const firstPage = await db.listRows({
		databaseId,
		tableId,
		queries: baseQueries,
	})

	if (firstPage.rows.length < KANBAN_TASKS_PAGE_SIZE || firstPage.rows.length >= firstPage.total) {
		return firstPage
	}

	const allRows = [...firstPage.rows]
	let cursor = firstPage.rows[firstPage.rows.length - 1].$id

	while (allRows.length < firstPage.total) {
		const nextPage = await db.listRows({
			databaseId,
			tableId,
			queries: [...baseQueries, Query.cursorAfter(cursor)],
		})

		if (nextPage.rows.length === 0) break

		allRows.push(...nextPage.rows)

		if (nextPage.rows.length < KANBAN_TASKS_PAGE_SIZE) break

		cursor = nextPage.rows[nextPage.rows.length - 1].$id
	}

	return {
		...firstPage,
		rows: allRows,
	}
}

export const createKanbanTask = async (data: CreateKanbanTaskPayload) => {
	return db.createRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: process.env.NEXT_PUBLIC_TABLE_KANBAN_TASKS!,
		rowId: ID.unique(),
		data,
	})
}

export const updateKanbanTask = async (taskId: string, data: Partial<CreateKanbanTaskPayload>) => {
	return db.updateRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: process.env.NEXT_PUBLIC_TABLE_KANBAN_TASKS!,
		rowId: taskId,
		data,
	})
}

export const deleteKanbanTask = async (taskId: string): Promise<void> => {
	try {
		const subtasksRes = await getKanbanSubtasks(taskId)

		const subtaskPromises = subtasksRes.rows.map(subtask => deleteKanbanSubtask(subtask.$id))

		await Promise.all(subtaskPromises)

		await db.deleteRow({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: process.env.NEXT_PUBLIC_TABLE_KANBAN_TASKS!,
			rowId: taskId,
		})
	} catch (error) {
		console.error('Failed to perform cascade delete for task:', error)
		throw error
	}
}

export const updateLegacyTaskNames = async (oldName: string, newName: string, userId?: string) => {
	try {
		const queries = userId
			? [Query.equal('assigneeId', userId), Query.limit(100)]
			: [Query.equal('assigneeName', oldName), Query.limit(100)]

		const tasks = await db.listRows({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: process.env.NEXT_PUBLIC_TABLE_KANBAN_TASKS!,
			queries,
		})

		const promises = tasks.rows.map(task =>
			db.updateRow({
				databaseId: process.env.NEXT_PUBLIC_DB_ID!,
				tableId: process.env.NEXT_PUBLIC_TABLE_KANBAN_TASKS!,
				rowId: task.$id,
				data: { assigneeName: newName },
			})
		)

		await Promise.all(promises)
		console.log('All legacy task names updated!')
	} catch (err) {
		console.error('Task legacy name migration failed:', err)
	}
}
