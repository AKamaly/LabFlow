// Who may use the nodes that run foreign code. Packs need the `native` permission in their manifest to
// ship or place them (the pack loader enforces it).

/** Pack permissions, as in the pack manifest. */
export type PackPermission = 'files' | 'network' | 'instruments' | 'native';

// Py.call runs the user's Python code, so it is held to the same rules.
export const NATIVE_NODE_KINDS = ['native.call', 'dotnet.new', 'dotnet.call', 'dotnet.get', 'dotnet.set', 'py.call'] as const;

/** The pack permission a node kind needs, or null when it needs none from this list. */
export function requiredPermission(kind: string): PackPermission | null {
  return (NATIVE_NODE_KINDS as readonly string[]).includes(kind) ? 'native' : null;
}

/** True when a pack with these permissions may register or place this node kind. */
export function packMayUse(kind: string, permissions: readonly PackPermission[]): boolean {
  const need = requiredPermission(kind);
  return need === null || permissions.includes(need);
}
