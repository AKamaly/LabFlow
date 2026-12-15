// The engine process protocol: requests from main to the engine, and events back.
// The shapes live in contracts.ts so other lanes compile without the engine; this file re-exports them.
export type { EngineRequest, EngineEvent, DiscoveredResource } from './contracts';

/** Main sends this (with one MessagePort) to give the engine a direct event line to a renderer. */
export const CONNECT_PORT = 'connectPort';
