import { deleteProjectChannelsAction, revokeProjectTeamPermissionsAction } from '@/app/actions/delete-project-channels'
import { CreateProjectPayload, Project } from '@/shared/types/project'
import { ID, Permission, Role } from 'appwrite'
import { account, db, teams } from '../appwrite'
import { deleteKanbanTask, getKanbanTasks } from './kanban-board-tasks/tasks'
import { deleteProjectNote, getProjectNotes } from './project-notes/notes'

export const createProject = async (data: CreateProjectPayload) => {
	const permissions = [
		Permission.read(Role.user(data.ownerId)),
		Permission.update(Role.user(data.ownerId)),
		Permission.delete(Role.user(data.ownerId)),
	]

	if (data.type === 'team' && data.teamId) {
		permissions.push(Permission.read(Role.team(data.teamId)))
		permissions.push(Permission.update(Role.team(data.teamId)))
	}

	return db.createRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
		rowId: ID.unique(),
		data: {
			...data,
			isFavorite: false,
		},
		permissions,
	})
}

export const getProjectById = async (projectId: string): Promise<Project> => {
	const response = await db.getRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
		rowId: projectId,
	})

	return response as unknown as Project
}

export const updateProject = async (projectId: string, data: Partial<CreateProjectPayload>): Promise<Project> => {
	const response = await db.updateRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
		rowId: projectId,
		data,
	})

	return response as unknown as Project
}

export const deleteProject = async (projectId: string): Promise<Project> => {
	try {
		const project = await getProjectById(projectId)

		const [tasksRes, notes, { jwt }] = await Promise.all([
			getKanbanTasks(projectId),
			getProjectNotes(projectId),
			account.createJWT(),
		])

		const taskPromises = tasksRes.rows.map(task => deleteKanbanTask(task.$id))
		const notePromises = notes.map(note => deleteProjectNote(projectId, note.$id))

		await Promise.all([...taskPromises, ...notePromises, deleteProjectChannelsAction(jwt, projectId)])

		if (project.teamId) {
			try {
				await teams.delete(project.teamId)
			} catch (teamError) {
				console.error(`Failed to delete Appwrite team ${project.teamId}:`, teamError)
			}
		}

		console.log(`Cascade delete finished for project: ${projectId}`)

		const response = await db.deleteRow({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
			rowId: projectId,
		})

		return response as unknown as Project
	} catch (error) {
		console.error('Failed to perform cascade delete for project:', error)
		throw error
	}
}

export const touchProject = async (projectId: string): Promise<Project> => {
	const response = await db.updateRow({
		databaseId: process.env.NEXT_PUBLIC_DB_ID!,
		tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
		rowId: projectId,
		data: {
			lastActivity: new Date().toISOString(),
		},
	})

	return response as unknown as Project
}

export const getTeamMembersCount = async (teamId: string) => {
	try {
		const response = await teams.listMemberships(teamId)
		return response.total
	} catch (error) {
		console.error('Failed to fetch team members count:', error)
		return 1
	}
}

export const convertToTeamProject = async (projectId: string, ownerId: string, projectTitle: string) => {
	try {
		const team = await teams.create(ID.unique(), `${projectTitle} Team`)

		const updatedProject = await db.updateRow({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
			rowId: projectId,
			data: {
				type: 'team',
				teamId: team.$id,
			},
			permissions: [
				Permission.read(Role.user(ownerId)),
				Permission.update(Role.user(ownerId)),
				Permission.delete(Role.user(ownerId)),
				Permission.read(Role.team(team.$id)),
				Permission.update(Role.team(team.$id)),
			],
		})

		return updatedProject
	} catch (error) {
		console.error('Conversion failed:', error)
		throw error
	}
}

export const clearProjectTeamData = async (projectId: string): Promise<void> => {
	const { jwt } = await account.createJWT()
	await deleteProjectChannelsAction(jwt, projectId)
}

export const revokeTeamPermissionsForProjectData = async (projectId: string): Promise<void> => {
	const { jwt } = await account.createJWT()
	await revokeProjectTeamPermissionsAction(jwt, projectId)
}

export const convertToSoloProject = async (
	projectId: string,
	ownerId: string,
	deleteTeamData: boolean,
	data: Partial<CreateProjectPayload>
) => {
	try {
		const currentProject = await getProjectById(projectId)

		if (deleteTeamData) {
			await clearProjectTeamData(projectId)
		} else {
			await revokeTeamPermissionsForProjectData(projectId)
		}

		const response = await db.updateRow({
			databaseId: process.env.NEXT_PUBLIC_DB_ID!,
			tableId: process.env.NEXT_PUBLIC_TABLE_PROJECTS!,
			rowId: projectId,
			data: {
				...data,
				type: 'solo',
				teamId: null,
			},
			permissions: [
				Permission.read(Role.user(ownerId)),
				Permission.update(Role.user(ownerId)),
				Permission.delete(Role.user(ownerId)),
			],
		})

		if (currentProject.teamId) {
			try {
				await teams.delete(currentProject.teamId)
			} catch (teamError) {
				console.error(`Failed to delete team ${currentProject.teamId} on conversion:`, teamError)
			}
		}

		return response
	} catch (error) {
		console.error('Failed to convert project to solo:', error)
		throw error
	}
}
