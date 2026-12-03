'use server'

import { CreateChannelPayload, CreateMessagePayload } from '@/shared/types/chat'
import { Permission, Role } from 'appwrite'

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

const buildDmPermissions = (authorId: string, participantIds: string[]) => {
	const uniqueReaders = Array.from(new Set([authorId, ...participantIds]))

	return [
		...uniqueReaders.map(id => Permission.read(Role.user(id))),
		Permission.update(Role.user(authorId)),
		Permission.delete(Role.user(authorId)),
	]
}

const createRowAsAdmin = async (tableId: string, data: Record<string, unknown>, permissions: string[]) => {
	const databaseId = process.env.NEXT_PUBLIC_DB_ID!

	const res = await fetch(`${getEndpoint()}/tablesdb/${databaseId}/tables/${tableId}/rows`, {
		method: 'POST',
		headers: getAdminHeaders(),
		body: JSON.stringify({
			rowId: 'unique()',
			data,
			permissions,
		}),
		cache: 'no-store',
	})

	if (!res.ok) {
		const errorText = await res.text()
		throw new Error(`Appwrite createRow failed: ${res.status} ${errorText}`)
	}

	return res.json()
}

export async function createDmChannelAction(jwt: string, payload: CreateChannelPayload) {
	const userId = await verifyUserFromJwt(jwt)

	if (userId !== payload.ownerId || payload.type !== 'dm' || !payload.dmParticipants?.includes(userId)) {
		throw new Error('Forbidden')
	}

	const permissions = buildDmPermissions(payload.ownerId, payload.dmParticipants)

	return createRowAsAdmin(
		process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS!,
		payload as unknown as Record<string, unknown>,
		permissions
	)
}

export async function sendDmMessageAction(jwt: string, payload: CreateMessagePayload) {
	const userId = await verifyUserFromJwt(jwt)

	if (userId !== payload.senderId) {
		throw new Error('Forbidden')
	}

	const databaseId = process.env.NEXT_PUBLIC_DB_ID!
	const channelsTable = process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS!
	const channelRes = await fetch(
		`${getEndpoint()}/tablesdb/${databaseId}/tables/${channelsTable}/rows/${encodeURIComponent(payload.channelId)}`,
		{
			headers: getAdminHeaders(),
			cache: 'no-store',
		}
	)

	if (!channelRes.ok) {
		throw new Error('Channel not found')
	}

	const channel = (await channelRes.json()) as { type?: string; dmParticipants?: string[] }

	if (channel.type !== 'dm' || !Array.isArray(channel.dmParticipants) || !channel.dmParticipants.includes(userId)) {
		throw new Error('Forbidden')
	}

	const permissions = buildDmPermissions(payload.senderId, channel.dmParticipants)

	return createRowAsAdmin(
		process.env.NEXT_PUBLIC_TABLE_PROJECT_MESSAGES!,
		{
			...payload,
			channel: payload.channelId,
			channelId: payload.channelId,
			isEdited: false,
		},
		permissions
	)
}
