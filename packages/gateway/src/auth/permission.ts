export function canAccess(modelScope: string[] | null, modelName: string): boolean {
  if (!modelScope || modelScope.length === 0) return true;
  return modelScope.some((scope) => {
    if (scope === '*') return true;
    if (scope.endsWith('*')) return modelName.startsWith(scope.slice(0, -1));
    return scope === modelName;
  });
}

export function matchesScope(modelName: string, scope: string): boolean {
  if (scope === '*') return true;
  if (scope.endsWith('*')) return modelName.startsWith(scope.slice(0, -1));
  return scope === modelName;
}