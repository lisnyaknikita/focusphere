'use server'

export async function removeTeamMember(teamId: string, membershipId: string): Promise<boolean> {
	if (!teamId || !membershipId) {
		throw new Error('teamId and membershipId are required')
	}

	const endpoint = process.env.NEXT_PUBLIC_APPWRITE_ENDPOINT!.replace(/\/+$/, '')

	const res = await fetch(
		`${endpoint}/teams/${encodeURIComponent(teamId)}/memberships/${encodeURIComponent(membershipId)}`,
		{
			method: 'DELETE',
			headers: {
				'X-Appwrite-Project': process.env.NEXT_PUBLIC_APPWRITE_PROJECT_ID!,
				'X-Appwrite-Key': process.env.APPWRITE_ADMIN_KEY || process.env.APPWRITE_API_KEY || '',
				'Content-Type': 'application/json',
			},
			cache: 'no-store',
		}
	)

	if (!res.ok) {
		const errorText = await res.text()
		throw new Error(`Failed to remove team member: ${res.status} ${errorText}`)
	}

	return true
}
