import type { CreateTeamRequest, Team, InterventionRequest, WarRoomState } from '../types';

const BASE_URL = '/api';

/** Create a new team with a project description and start the lead agent */
export async function createTeam(request: CreateTeamRequest): Promise<Team> {
  const response = await fetch(`${BASE_URL}/teams`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    throw new Error(`Failed to create team: ${response.status} ${response.statusText}`);
  }
  return response.json() as Promise<Team>;
}

/** Get the current status of a team */
export async function getTeam(teamId: string): Promise<Team> {
  const response = await fetch(`${BASE_URL}/teams/${teamId}`);
  if (!response.ok) {
    throw new Error(`Failed to get team: ${response.status} ${response.statusText}`);
  }
  return response.json() as Promise<Team>;
}

/** Fetch the full war room state (tasks, messages, members) */
export async function fetchWarRoomState(teamId: string): Promise<WarRoomState> {
  const response = await fetch(`${BASE_URL}/teams/${teamId}/warroom`);
  if (!response.ok) {
    throw new Error(`Failed to fetch war room state: ${response.status} ${response.statusText}`);
  }
  return response.json() as Promise<WarRoomState>;
}

/** Terminate a team session */
export async function deleteTeam(teamId: string): Promise<void> {
  const response = await fetch(`${BASE_URL}/teams/${teamId}`, {
    method: 'DELETE',
  });
  if (!response.ok) {
    throw new Error(`Failed to delete team: ${response.status} ${response.statusText}`);
  }
}

/** Send an intervention message to the lead agent */
export async function sendIntervention(
  teamId: string,
  request: InterventionRequest,
): Promise<void> {
  const response = await fetch(`${BASE_URL}/teams/${teamId}/intervene`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(request),
  });
  if (!response.ok) {
    throw new Error(`Failed to send intervention: ${response.status} ${response.statusText}`);
  }
}
