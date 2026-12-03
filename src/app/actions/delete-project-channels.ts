'use server'

import { Permission, Query, Role } from 'appwrite'

interface ChannelSummary {
	$id: string
	type?: string
	dmParticipants?: string[]
}

const getEndpoint = () => process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT!.replace(/\/+$/, '')

const getAdminHeaders = () => ({
	'X-Appwrite-Project': process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!,
	'X-Appwrite-Key': process.env.APPWRITE_ADMIN_KEY || process.env.APPWRITE_API_KEY || '',
	'Content-Type': 'application/json',
})

const verifyUserFromJwt = async (jwt: string): Promise<string> => {
	const res = await fetch(`${getEndpoint()}/account`, {
		headers: {
			'X-Appwrite-Project': process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!,
			'X-Appwrite-JWT': jwt,
		},
		cache: 'no-store',
	})

	if (!res.ok) {
		throw new Error('Unauthorized')
	}

	const user = (await res.json()) as { $id: string }
	return user.$id
}

const verifyOwnerAndListChannels = async (
	jwt: string,
	projectId: string
): Promise<{ userId: string; channels: ChannelSummary[] }> => {
	const userId = await verifyUserFromJwt(jwt)
	const endpoint = getEndpoint()
	const headers = getAdminHeaders()
	const databaseId = process.env.NEXT_PUBLIC_DB_ID!
	const projectsTable = process.env.NEXT_PUBLIC_TABLE_PROJECTS!
	const channelsTable = process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS!

	const projectRes = await fetch(
		`${endpoint}/tablesdb/${databaseId}/tables/${projectsTable}/rows/${encodeURIComponent(projectId)}`,
		{ headers, cache: 'no-store' }
	)

	if (!projectRes.ok) {
		throw new Error('Project not found')
	}

	const project = (await projectRes.json()) as { ownerId?: string }
	if (project.ownerId !== userId) {
		throw new Error('Forbidden')
	}

	const params = new URLSearchParams()
	params.append('queries[0]', Query.equal('projectId', projectId))
	params.append('queries[1]', Query.limit(100))

	const channelsRes = await fetch(
		`${endpoint}/tablesdb/${databaseId}/tables/${channelsTable}/rows?${params.toString()}`,
		{ headers, cache: 'no-store' }
	)

	if (!channelsRes.ok) {
		const errorText = await channelsRes.text()
		throw new Error(`Failed to list project channels: ${channelsRes.status} ${errorText}`)
	}

	const channelsData = (await channelsRes.json()) as { rows?: ChannelSummary[] }
	return { userId, channels: channelsData.rows || [] }
}

const deleteChannelRow = async (channelId: string) => {
	const endpoint = getEndpoint()
	const databaseId = process.env.NEXT_PUBLIC_DB_ID!
	const channelsTable = process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS!

	const delRes = await fetch(
		`${endpoint}/tablesdb/${databaseId}/tables/${channelsTable}/rows/${encodeURIComponent(channelId)}`,
		{ method: 'DELETE', headers: getAdminHeaders(), cache: 'no-store' }
	)
	if (!delRes.ok) {
		const errorText = await delRes.text()
		throw new Error(`Failed to delete channel ${channelId}: ${delRes.status} ${errorText}`)
	}
}

const updateRowPermissions = async (tableId: string, rowId: string, permissions: string[]) => {
	const endpoint = getEndpoint()
	const databaseId = process.env.NEXT_PUBLIC_DB_ID!

	const res = await fetch(`${endpoint}/tablesdb/${databaseId}/tables/${tableId}/rows/${encodeURIComponent(rowId)}`, {
		method: 'PATCH',
		headers: getAdminHeaders(),
		body: JSON.stringify({ permissions }),
		cache: 'no-store',
	})
	if (!res.ok) {
		const errorText = await res.text()
		throw new Error(`Failed to update permissions for ${rowId}: ${res.status} ${errorText}`)
	}
}

export async function deleteProjectChannelsAction(jwt: string, projectId: string): Promise<void> {
	const { channels } = await verifyOwnerAndListChannels(jwt, projectId)
	await Promise.all(channels.map(ch => deleteChannelRow(ch.$id)))
}

export async function revokeProjectTeamPermissionsAction(jwt: string, projectId: string): Promise<void> {
	const { userId, channels } = await verifyOwnerAndListChannels(jwt, projectId)
	const endpoint = getEndpoint()
	const headers = getAdminHeaders()
	const databaseId = process.env.NEXT_PUBLIC_DB_ID!
	const channelsTable = process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS!
	const messagesTable = process.env.NEXT_PUBLIC_TABLE_PROJECT_MESSAGES!

	const ownerPermissions = [
		Permission.read(Role.user(userId)),
		Permission.update(Role.user(userId)),
		Permission.delete(Role.user(userId)),
	]

	await Promise.all(
		channels.map(async ch => {
			if (ch.type === 'dm' && !ch.dmParticipants?.includes(userId)) {
				await deleteChannelRow(ch.$id)
				return
			}

			await updateRowPermissions(channelsTable, ch.$id, ownerPermissions)

			let cursor: string | undefined
			while (true) {
				const params = new URLSearchParams()
				params.append('queries[0]', Query.equal('channelId', ch.$id))
				params.append('queries[1]', Query.limit(100))
				if (cursor) {
					params.append('queries[2]', Query.cursorAfter(cursor))
				}

				const msgRes = await fetch(
					`${endpoint}/tablesdb/${databaseId}/tables/${messagesTable}/rows?${params.toString()}`,
					{ headers, cache: 'no-store' }
				)
				if (!msgRes.ok) {
					const errorText = await msgRes.text()
					throw new Error(`Failed to list messages for channel ${ch.$id}: ${msgRes.status} ${errorText}`)
				}

				const msgData = (await msgRes.json()) as { rows?: Array<{ $id: string }> }
				const rows = msgData.rows || []
				if (rows.length === 0) break

				await Promise.all(rows.map(m => updateRowPermissions(messagesTable, m.$id, ownerPermissions)))

				if (rows.length < 100) break
				cursor = rows[rows.length - 1].$id
			}
		})
	)
}
