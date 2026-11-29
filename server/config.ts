import { createHmac } from 'node:crypto';

export const agentName = process.env.AGENT_NAME || 'janlekha-interview';
export const port = Number(process.env.PORT || 3000);
export const workerKey = () => process.env.AGENT_API_SECRET || (process.env.LIVEKIT_API_SECRET
  ? createHmac('sha256', process.env.LIVEKIT_API_SECRET).update('janlekha-agent-api-v1').digest('base64url')
  : undefined);
export const voiceAvailable = () => Boolean(process.env.LIVEKIT_URL && process.env.LIVEKIT_API_KEY &&
  process.env.LIVEKIT_API_SECRET && process.env.GEMINI_API_KEY && process.env.SARVAM_API_KEY);
