'use client'

import { getTeamMembersWithNames } from '@/app/actions/get-team-members'
import { client } from '@/lib/appwrite'
import {
	createChannel,
	deleteChannel,
	deleteMessage,
	getChannels,
	getMessages,
	MESSAGES_PAGE_SIZE,
	sendMessage,
	updateChannel,
	updateMessage,
} from '@/lib/projects/chat/chat'
import { getKanbanTasks } from '@/lib/projects/kanban-board-tasks/tasks'
import { ChatChannel, ChatMessage, CreateChannelPayload, TeamMember } from '@/shared/types/chat'
import { KanbanTask } from '@/shared/types/kanban-task'
import { Project } from '@/shared/types/project'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback, useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'

export const useChat = (project: Project, currentUserId?: string) => {
	const queryClient = useQueryClient()
	const projectId = project?.$id

	const [activeChannel, setActiveChannel] = useState<ChatChannel | null>(null)
	const [messages, setMessages] = useState<ChatMessage[]>([])
	const [isLoadingMessages, setIsLoadingMessages] = useState(false)
	const [isLoadingOlderMessages, setIsLoadingOlderMessages] = useState(false)
	const [hasMoreMessages, setHasMoreMessages] = useState(false)
	const [unreadChannelIds, setUnreadChannelIds] = useState<Set<string>>(new Set())
	const [isUnreadLoaded, setIsUnreadLoaded] = useState(false)
	const [lastReadMap, setLastReadMap] = useState<Record<string, string>>({})
	const [activeUnreadThresholdId, setActiveUnreadThresholdId] = useState<string | null>(null)

	const lastReadMapRef = useRef<Record<string, string>>({})
	lastReadMapRef.current = lastReadMap

	const unreadChannelIdsRef = useRef<Set<string>>(unreadChannelIds)
	unreadChannelIdsRef.current = unreadChannelIds

	useEffect(() => {
		if (!projectId || !currentUserId) return

		const unreadKey = `focusphere_unread_${currentUserId}_${projectId}`
		const storedUnread = localStorage.getItem(unreadKey)
		if (storedUnread) {
			try {
				const parsed = JSON.parse(storedUnread)
				if (Array.isArray(parsed)) {
					setUnreadChannelIds(new Set(parsed))
				}
			} catch (err) {
				console.error('Failed to parse unread channels from localStorage:', err)
			}
		}

		const lastReadKey = `focusphere_last_read_${currentUserId}_${projectId}`
		const storedLastRead = localStorage.getItem(lastReadKey)
		if (storedLastRead) {
			try {
				const parsed = JSON.parse(storedLastRead)
				if (parsed && typeof parsed === 'object') {
					setLastReadMap(parsed)
				}
			} catch (err) {
				console.error('Failed to parse lastReadMap from localStorage:', err)
			}
		}

		setIsUnreadLoaded(true)
	}, [projectId, currentUserId])

	useEffect(() => {
		if (!projectId || !currentUserId || !isUnreadLoaded) return

		const key = `focusphere_unread_${currentUserId}_${projectId}`
		if (unreadChannelIds.size === 0) {
			localStorage.removeItem(key)
		} else {
			localStorage.setItem(key, JSON.stringify(Array.from(unreadChannelIds)))
		}
	}, [unreadChannelIds, projectId, currentUserId, isUnreadLoaded])

	const markChannelAsRead = useCallback(
		(channelId: string, messageId: string) => {
			if (!projectId || !currentUserId || !messageId) return
			setLastReadMap(prev => {
				const next = { ...prev, [channelId]: messageId }
				const key = `focusphere_last_read_${currentUserId}_${projectId}`
				localStorage.setItem(key, JSON.stringify(next))
				return next
			})
		},
		[projectId, currentUserId]
	)

	const activeChannelRef = useRef<ChatChannel | null>(null)
	activeChannelRef.current = activeChannel
	const messagesRequestRef = useRef(0)
	const isLoadingOlderMessagesRef = useRef(false)

	const currentUserIdRef = useRef<string | undefined>(currentUserId)
	currentUserIdRef.current = currentUserId

	const handleSetActiveChannel = useCallback((channel: ChatChannel | null) => {
		if (activeChannelRef.current?.$id !== channel?.$id) {
			messagesRequestRef.current += 1
		}
		activeChannelRef.current = channel
		setActiveChannel(channel)
		if (!channel) {
			setActiveUnreadThresholdId(null)
			return
		}

		if (unreadChannelIdsRef.current.has(channel.$id)) {
			const threshold = lastReadMapRef.current[channel.$id] || 'FIRST_UNREAD'
			setActiveUnreadThresholdId(threshold)
			setUnreadChannelIds(prev => {
				const next = new Set(prev)
				next.delete(channel.$id)
				return next
			})
		} else {
			setActiveUnreadThresholdId(null)
		}
	}, [])

	const { data: rawTeammates } = useQuery({
		queryKey: ['team-members', project?.teamId],
		queryFn: async () => {
			const res = await getTeamMembersWithNames(project.teamId!)

			if (res && typeof res === 'object' && !Array.isArray(res)) {
				throw new Error('Chat fallback: teammates fetch failed')
			}

			return Array.isArray(res) ? res : ([] as TeamMember[])
		},
		enabled: !!project?.teamId,
		staleTime: 1 * 60 * 1000,
	})
	const teammates = Array.isArray(rawTeammates) ? rawTeammates : []

	const { data: rawChannels } = useQuery({
		queryKey: ['chat-channels', projectId],
		queryFn: async () => {
			try {
				const res = await getChannels(projectId!)
				return res && Array.isArray(res.rows) ? (res.rows as unknown as ChatChannel[]) : []
			} catch (err) {
				console.error('Error in getChannels query:', err)
				return [] as ChatChannel[]
			}
		},
		enabled: !!projectId,
		staleTime: 1 * 60 * 1000,
	})
	const allChannels = Array.isArray(rawChannels) ? rawChannels : []

	const allChannelsRef = useRef<ChatChannel[]>([])
	allChannelsRef.current = allChannels

	const getFallbackChannel = useCallback((removedChannelId: string) => {
		const remainingChannels = allChannelsRef.current.filter(channel => channel.$id !== removedChannelId)
		return remainingChannels.find(channel => channel.type !== 'dm') ?? remainingChannels[0] ?? null
	}, [])

	const { data: rawTasks } = useQuery({
		queryKey: ['kanban-tasks', projectId],
		queryFn: async () => {
			try {
				const res = await getKanbanTasks(projectId!)
				return res && Array.isArray(res.rows) ? (res.rows as unknown as KanbanTask[]) : []
			} catch (err) {
				console.error('Error in getKanbanTasks query:', err)
				return [] as KanbanTask[]
			}
		},
		enabled: !!projectId,
		staleTime: 2 * 60 * 1000,
	})
	const tasks = Array.isArray(rawTasks) ? rawTasks : []

	const channels = allChannels.filter(ch => ch.type !== 'dm')
	const dmChannels = allChannels.filter(ch => ch.type === 'dm')

	useEffect(() => {
		if (channels.length > 0 && !activeChannel) {
			handleSetActiveChannel(channels[0])
		}
	}, [channels, activeChannel, handleSetActiveChannel])

	const mergeMessages = useCallback((current: ChatMessage[], incoming: ChatMessage[]) => {
		const byId = new Map(current.map(message => [message.$id, message]))
		incoming.forEach(message => byId.set(message.$id, message))

		return Array.from(byId.values()).sort((a, b) => {
			const byDate = a.$createdAt.localeCompare(b.$createdAt)
			return byDate || a.$id.localeCompare(b.$id)
		})
	}, [])

	useEffect(() => {
		if (!activeChannel?.$id) {
			messagesRequestRef.current += 1
			isLoadingOlderMessagesRef.current = false
			setMessages([])
			setHasMoreMessages(false)
			setIsLoadingMessages(false)
			setIsLoadingOlderMessages(false)
			return
		}
		const channelId = activeChannel.$id
		const requestId = ++messagesRequestRef.current

		const fetchMessages = async () => {
			setIsLoadingMessages(true)
			setHasMoreMessages(false)
			try {
				const res = await getMessages(channelId)
				if (requestId !== messagesRequestRef.current) return

				const docs = res.rows as unknown as ChatMessage[]
				const fetchedMessages = Array.isArray(docs) ? [...docs].reverse() : []
				setMessages(prev => mergeMessages(prev, fetchedMessages))
				setHasMoreMessages(fetchedMessages.length === MESSAGES_PAGE_SIZE)
				if (fetchedMessages.length > 0) {
					const latestMsg = fetchedMessages[fetchedMessages.length - 1]
					markChannelAsRead(channelId, latestMsg.$id)
				}
			} catch (err: unknown) {
				if (requestId === messagesRequestRef.current) {
					console.error('Failed to fetch messages:', err)
				}
			} finally {
				if (requestId === messagesRequestRef.current) {
					setIsLoadingMessages(false)
				}
			}
		}

		setMessages([])
		fetchMessages()
	}, [activeChannel?.$id, markChannelAsRead, mergeMessages])

	const loadOlderMessages = useCallback(async () => {
		const channelId = activeChannelRef.current?.$id
		const oldestMessageId = messages[0]?.$id
		if (!channelId || !oldestMessageId || !hasMoreMessages || isLoadingOlderMessagesRef.current) return

		isLoadingOlderMessagesRef.current = true
		setIsLoadingOlderMessages(true)
		try {
			const res = await getMessages(channelId, oldestMessageId)
			if (activeChannelRef.current?.$id !== channelId) return

			const docs = res.rows as unknown as ChatMessage[]
			const olderMessages = Array.isArray(docs) ? [...docs].reverse() : []
			setMessages(prev => mergeMessages(prev, olderMessages))
			setHasMoreMessages(olderMessages.length === MESSAGES_PAGE_SIZE)
		} catch (err: unknown) {
			console.error('Failed to load older messages:', err)
			toast.error('Failed to load older messages')
		} finally {
			isLoadingOlderMessagesRef.current = false
			setIsLoadingOlderMessages(false)
		}
	}, [hasMoreMessages, mergeMessages, messages])

	const handleCreateChannel = async (name: string, ownerId: string) => {
		if (!project) return
		const payload: CreateChannelPayload = {
			name,
			projectId: project.$id,
			type: 'public',
			ownerId,
			teamId: project.teamId,
		}

		try {
			const newChannel = (await createChannel(payload)) as unknown as ChatChannel
			await queryClient.invalidateQueries({ queryKey: ['chat-channels', projectId] })
			handleSetActiveChannel(newChannel)
		} catch (err: unknown) {
			console.error(err)
			toast.error('Failed to create channel')
		}
	}

	const handleUpdateChannel = async (id: string, name: string) => {
		try {
			await updateChannel(id, name)
			await queryClient.invalidateQueries({ queryKey: ['chat-channels', projectId] })
			if (activeChannel?.$id === id) {
				setActiveChannel(prev => (prev ? { ...prev, name } : null))
			}
		} catch (err: unknown) {
			console.error(err)
			toast.error('Failed to rename channel')
		}
	}

	const handleDeleteChannel = async (id: string) => {
		const deletePromise = deleteChannel(id)
		toast.promise(deletePromise, {
			loading: 'Deleting channel...',
			success: 'Channel deleted successfully',
			error: 'Failed to delete channel',
		})

		try {
			await deletePromise
			if (activeChannelRef.current?.$id === id) {
				handleSetActiveChannel(getFallbackChannel(id))
			}
			await queryClient.invalidateQueries({ queryKey: ['chat-channels', projectId] })
		} catch (err: unknown) {
			console.error(err)
		}
	}

	const handleOpenDM = async (currentUserId: string, targetMember: TeamMember) => {
		if (!project) return

		const existingDM = dmChannels.find(
			ch =>
				ch.type === 'dm' &&
				ch.dmParticipants?.includes(currentUserId) &&
				ch.dmParticipants?.includes(targetMember.userId)
		)

		if (existingDM) {
			handleSetActiveChannel(existingDM)
			return
		}

		const payload: CreateChannelPayload = {
			name: `dm-${currentUserId}-${targetMember.userId}`,
			projectId: project.$id,
			type: 'dm',
			ownerId: currentUserId,
			teamId: project.teamId,
			dmParticipants: [currentUserId, targetMember.userId],
		}

		try {
			const newChannel = (await createChannel(payload)) as unknown as ChatChannel
			await queryClient.invalidateQueries({ queryKey: ['chat-channels', projectId] })
			handleSetActiveChannel(newChannel)
		} catch (err: unknown) {
			console.error(err)
			toast.error('Failed to open direct message')
		}
	}

	const handleSendMessage = async (
		content: string,
		userId: string,
		userName: string,
		avatar?: string,
		replyToMessageId?: string
	) => {
		if (!activeChannel || !project) return

		const optimisticId = `temp-${Date.now()}`
		const optimisticMessage: ChatMessage = {
			$id: optimisticId,
			$createdAt: new Date().toISOString(),
			$updatedAt: new Date().toISOString(),
			$permissions: [],
			$collectionId: '',
			$databaseId: '',
			$sequence: 0,
			content,
			channelId: activeChannel.$id,
			senderId: userId,
			senderName: userName,
			senderAvatar: avatar,
			replyToMessageId,
		}

		setMessages(prev => [...prev, optimisticMessage])

		try {
			const dmParticipants = activeChannel.type === 'dm' ? activeChannel.dmParticipants : undefined
			await sendMessage(
				{
					content,
					channelId: activeChannel.$id,
					senderId: userId,
					senderName: userName,
					senderAvatar: avatar,
					replyToMessageId,
				},
				project.teamId,
				dmParticipants
			)
		} catch (err: unknown) {
			setMessages(prev => prev.filter(m => m.$id !== optimisticMessage.$id))
			console.error(err)
			toast.error('Failed to send message')
		}
	}

	const handleUpdateMessage = async (messageId: string, newContent: string) => {
		const oldMessages = [...messages]
		setMessages(prev =>
			prev.map(m => (m.$id === messageId ? { ...m, content: newContent, $updatedAt: new Date().toISOString() } : m))
		)
		try {
			await updateMessage(messageId, newContent)
		} catch (err: unknown) {
			setMessages(oldMessages)
			console.error(err)
			toast.error('Failed to edit message')
		}
	}

	const handleDeleteMessage = async (messageId: string) => {
		const oldMessages = [...messages]
		setMessages(prev => prev.filter(m => m.$id !== messageId))
		try {
			await deleteMessage(messageId)
		} catch (err: unknown) {
			setMessages(oldMessages)
			console.error(err)
			toast.error('Failed to delete message')
		}
	}

	useEffect(() => {
		if (!projectId) return

		const unsubscribe = client.subscribe(
			`tablesdb.${process.env.NEXT_PUBLIC_DB_ID}.tables.${process.env.NEXT_PUBLIC_TABLE_PROJECT_MESSAGES}.rows`,
			response => {
				const events = response.events
				const payload = response.payload as unknown as ChatMessage

				const isChannelInProject = allChannelsRef.current.some(ch => ch.$id === payload.channelId)

				if (!isChannelInProject) return

				if (payload.channelId === activeChannelRef.current?.$id) {
					if (events.some(e => e.includes('.create'))) {
						setMessages(prev => {
							if (prev.some(m => m.$id === payload.$id)) return prev

							const tempMessageIndex = prev.findIndex(
								m => m.$id.startsWith('temp-') && m.senderId === payload.senderId && m.content === payload.content
							)

							if (tempMessageIndex !== -1) {
								const updated = [...prev]
								updated[tempMessageIndex] = payload
								return updated
							}

							return mergeMessages(prev, [payload])
						})
						markChannelAsRead(payload.channelId, payload.$id)
					}

					if (events.some(e => e.includes('.update'))) {
						setMessages(prev => prev.map(m => (m.$id === payload.$id ? payload : m)))
					}

					if (events.some(e => e.includes('.delete'))) {
						setMessages(prev => prev.filter(m => m.$id !== payload.$id))
					}
					return
				}

				if (events.some(e => e.includes('.create')) && payload.senderId !== currentUserIdRef.current) {
					setUnreadChannelIds(prev => {
						if (prev.has(payload.channelId)) return prev
						const next = new Set(prev)
						next.add(payload.channelId)
						return next
					})
				}
			}
		)

		return () => unsubscribe()
	}, [projectId, markChannelAsRead, mergeMessages])

	useEffect(() => {
		if (!projectId) return

		const unsubscribe = client.subscribe(
			`tablesdb.${process.env.NEXT_PUBLIC_DB_ID}.tables.${process.env.NEXT_PUBLIC_TABLE_PROJECT_CHANNELS}.rows`,
			response => {
				const payload = response.payload as unknown as ChatChannel
				const isDeleted = response.events.some(event => event.includes('.delete'))
				if (isDeleted && activeChannelRef.current?.$id === payload.$id) {
					handleSetActiveChannel(getFallbackChannel(payload.$id))
				}

				if (payload.projectId === projectId) {
					queryClient.invalidateQueries({ queryKey: ['chat-channels', projectId] })
				}
			}
		)

		return () => unsubscribe()
	}, [getFallbackChannel, handleSetActiveChannel, projectId, queryClient])

	return {
		teammates,
		channels,
		dmChannels,
		activeChannel,
		setActiveChannel: handleSetActiveChannel,
		messages,
		isLoadingMessages,
		isLoadingOlderMessages,
		hasMoreMessages,
		loadOlderMessages,
		unreadChannelIds,
		activeUnreadThresholdId,
		createChannel: handleCreateChannel,
		sendMessage: handleSendMessage,
		updateMessage: handleUpdateMessage,
		deleteMessage: handleDeleteMessage,
		updateChannel: handleUpdateChannel,
		deleteChannel: handleDeleteChannel,
		openDM: handleOpenDM,
		tasks,
	}
}
