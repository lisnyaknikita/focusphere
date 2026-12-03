'use server'

import { TeamMember } from '@/shared/types/chat'

interface AppwriteMembership {
	$id: string
	userId: string
	userName: string
	userEmail: string
	roles: string[]
}

const getAppwriteHeaders = () => ({
	'X-Appwrite-Project': process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!,
	'X-Appwrite-Key': process.env.APPWRITE_ADMIN_KEY || process.env.APPWRITE_API_KEY || '',
	'Content-Type': 'application/json',
})

export async function getTeamMembersWithNames(teamId: string): Promise<TeamMember[]> {
	const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT!.replace(/\/+$/, '')
	const headers = getAppwriteHeaders()

	const membershipsRes = await fetch(`${endpoint}/teams/${encodeURIComponent(teamId)}/memberships`, {
		headers,
		cache: 'no-store',
	})

	if (!membershipsRes.ok) {
		const errorText = await membershipsRes.text()
		throw new Error(`Failed to list team memberships: ${membershipsRes.status} ${errorText}`)
	}

	const membershipsData = (await membershipsRes.json()) as { memberships: AppwriteMembership[] }

	const enriched = await Promise.all(
		(membershipsData.memberships || []).map(async m => {
			let userName = m.userName
			let userEmail = m.userEmail

			if (!userName) {
				try {
					const userRes = await fetch(`${endpoint}/users/${encodeURIComponent(m.userId)}`, {
						headers,
						cache: 'no-store',
					})
					if (userRes.ok) {
						const user = (await userRes.json()) as { name?: string; email?: string }
						userName = user.name || 'Unknown'
						userEmail = user.email || ''
					} else {
						userName = 'Unknown'
						userEmail = ''
					}
				} catch {
					userName = 'Unknown'
					userEmail = ''
				}
			}

			return {
				$id: m.$id,
				userId: m.userId,
				userName,
				userEmail,
				roles: m.roles,
			}
		})
	)

	return enriched
}
