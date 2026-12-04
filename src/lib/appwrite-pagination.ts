import { Query } from 'appwrite'
import { db } from './appwrite'

interface ListAllRowsParams {
	databaseId: string
	tableId: string
	queries?: string[]
	pageSize?: number
}

export const listAllRows = async ({ databaseId, tableId, queries = [], pageSize = 200 }: ListAllRowsParams) => {
	const baseQueries = [...queries, Query.limit(pageSize)]

	const firstPage = await db.listRows({
		databaseId,
		tableId,
		queries: baseQueries,
	})

	if (firstPage.rows.length < pageSize || firstPage.rows.length >= firstPage.total) {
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

		if (nextPage.rows.length < pageSize) break

		cursor = nextPage.rows[nextPage.rows.length - 1].$id
	}

	return {
		...firstPage,
		rows: allRows,
	}
}
