import { createDmChannelAction, sendDmMessageAction } from '@/app/actions/dm-chat'
import { account, db, teams } from '@/lib/appwrite'
import { CreateChannelPayload, CreateMessagePayload } from '@/shared/types/chat'
import { ID, Permission, Query, Role } from 'appwrite'

const CHANNELS_TABLE = process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS!
const MESSAGES_TABLE = process.env.NEXT_PUBLIC_TABLE_PROJECT_MESSAGES!
export const getTeamMembers = async (teamId: string) => {
	return await teams.listMemberships(teamId)
}

const CHANNELS_PAGE_SIZE = 100

export const getChannels = async (projectId: string) => {
	return db.listRows({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: CHANNELS_TABLE,
		queries: [Query.equal('projectId', projectId), Query.limit(CHANNELS_PAGE_SIZE)],
	})
}

const buildChatPermissions = (authorId: string, teamId?: string, dmParticipants?: string[]) => {
	const permissions = [
		Permission.read(Role.user(authorId)),
		Permission.update(Role.user(authorId)),
		Permission.delete(Role.user(authorId)),
	]

	if (dmParticipants && dmParticipants.length > 0) {
		for (const participantId of dmParticipants) {
			if (participantId !== authorId) {
				permissions.push(Permission.read(Role.user(participantId)))
			}
		}
	} else if (teamId) {
		permissions.push(Permission.read(Role.team(teamId)))
		permissions.push(Permission.delete(Role.team(teamId)))
	}

	return permissions
}

export const createChannel = async (payload: CreateChannelPayload) => {
	if (payload.type === 'dm') {
		const { jwt } = await account.createJWT()
		return createDmChannelAction(jwt, payload)
	}

	const permissions = buildChatPermissions(payload.ownerId, payload.teamId)

	const { ...data } = payload

	return db.createRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: CHANNELS_TABLE,
		rowId: ID.unique(),
		data,
		permissions,
	})
}

export const updateChannel = async (channelId: string, name: string) => {
	return db.updateRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: CHANNELS_TABLE,
		rowId: channelId,
		data: { name },
	})
}

export const deleteChannel = async (channelId: string) => {
	try {
		return await db.deleteRow({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: CHANNELS_TABLE,
			rowId: channelId,
		})
	} catch (error) {
		console.error('Error during channel delete:', error)
		throw error
	}
}

export const MESSAGES_PAGE_SIZE = 50

export const getMessages = async (channelId: string, cursorAfter?: string) => {
	const queries = [Query.equal('channelId', channelId), Query.orderDesc('$createdAt'), Query.limit(MESSAGES_PAGE_SIZE)]

	if (cursorAfter) {
		queries.push(Query.cursorAfter(cursorAfter))
	}

	return db.listRows({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: MESSAGES_TABLE,
		queries,
	})
}

export const sendMessage = async (payload: CreateMessagePayload, teamId?: string, dmParticipants?: string[]) => {
	if (dmParticipants && dmParticipants.length > 0) {
		const { jwt } = await account.createJWT()
		return sendDmMessageAction(jwt, payload)
	}

	const permissions = buildChatPermissions(payload.senderId, teamId)

	return db.createRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: MESSAGES_TABLE,
		rowId: ID.unique(),
		data: {
			...payload,
			channel: payload.channelId,
			channelId: payload.channelId,
			isEdited: false,
		},
		permissions,
	})
}

export const updateMessage = async (messageId: string, content: string) => {
	return db.updateRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: MESSAGES_TABLE,
		rowId: messageId,
		data: {
			content,
			isEdited: true,
		},
	})
}

export const deleteMessage = async (messageId: string) => {
	return db.deleteRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: MESSAGES_TABLE,
		rowId: messageId,
	})
}

export const updateLegacyNames = async (userId: string, newName: string) => {
	try {
		const messages = db.listRows({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: MESSAGES_TABLE,
			queries: [Query.equal('senderId', userId), Query.limit(100)],
		})

		const promises = (await messages).rows.map(message =>
			db.updateRow({
				databaseId: process.env.NEXT_PUBLIC_DB_ID!,
				tableId: MESSAGES_TABLE,
				rowId: message.$id,
				data: { senderName: newName },
			})
		)

		await Promise.all(promises)
		console.log('All legacy messages updated!')
	} catch (err) {
		console.error('Migration failed:', err)
	}
}
